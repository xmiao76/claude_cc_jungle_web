//! How a move is chosen, for both builds.
//!
//! [`Policy::choose`] is the Arena's `choose-move`: a pure function of the
//! snapshot, the referee's legal list, the node budget, the difficulty and the
//! seed. It holds a searcher only to avoid re-allocating the table, and clears
//! it on every call, so earlier calls -- and any number of renders -- cannot
//! change an answer. The site's time-limited AI shares the [`Level`] depth caps,
//! and its test-only node path calls `choose` itself, which is what makes the
//! two builds' strategy decisions comparable at all.

use jungle_core::bitboard::enemy_den;
use jungle_core::position::Position;
use jungle_search::{Limits, Searcher};

use crate::rng::SplitMix64;
use crate::wire::{PlyMove, Snapshot};

/// Transposition table size handed to `Searcher::new`. `TranspositionTable`
/// rounds down to a power of two and halves it, so this is 8 MiB. Fixed, not
/// derived from the budget: table size changes search results, and native
/// parity runs must use the same one.
pub const POLICY_TT_MB: usize = 16;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Level {
    Easy,
    Medium,
    Hard,
}

impl Level {
    /// The depth cap per level, shared with the site. Easy and Medium keep the
    /// depths the site has always used (3 and 5); Hard is bounded only by its
    /// budget, nodes in the Arena and time on the site.
    pub const fn depth_limit(self) -> Option<i32> {
        match self {
            Level::Easy => Some(3),
            Level::Medium => Some(5),
            Level::Hard => None,
        }
    }

    pub const fn from_index(i: u32) -> Option<Level> {
        match i {
            0 => Some(Level::Easy),
            1 => Some(Level::Medium),
            2 => Some(Level::Hard),
            _ => None,
        }
    }

    pub const fn name(self) -> &'static str {
        match self {
            Level::Easy => "easy",
            Level::Medium => "medium",
            Level::Hard => "hard",
        }
    }
}

/// A choice and how it was reached, for tests and diagnostics.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Decision {
    /// Index into the supplied legal list.
    pub index: u32,
    /// False when the answer came from [`fallback_index`] instead of a search.
    pub searched: bool,
    pub depth: i32,
    pub nodes: u64,
    pub score: i32,
}

pub struct Policy {
    searcher: Searcher,
}

impl Default for Policy {
    fn default() -> Self {
        Policy::new()
    }
}

impl Policy {
    pub fn new() -> Policy {
        Policy {
            searcher: Searcher::new(POLICY_TT_MB),
        }
    }

    /// The Arena's `choose-move`. Always returns an index inside `legal` (or 0
    /// for an empty list, which the contract never sends).
    pub fn choose(
        &mut self,
        snap: &Snapshot,
        legal: &[PlyMove],
        node_budget: u32,
        level: Level,
        seed: u32,
    ) -> u32 {
        self.decide(snap, legal, node_budget, level, seed).index
    }

    pub fn decide(
        &mut self,
        snap: &Snapshot,
        legal: &[PlyMove],
        node_budget: u32,
        level: Level,
        seed: u32,
    ) -> Decision {
        let unsearched = |index: u32| Decision {
            index,
            searched: false,
            depth: 0,
            nodes: 0,
            score: 0,
        };
        if legal.len() <= 1 {
            return unsearched(0);
        }
        // A malformed snapshot cannot be searched, but index 0 of the
        // referee's own list is still legal.
        let Ok(mut pos) = snap.position() else {
            return unsearched(0);
        };

        // The seed decides the root order among equals: tried in this order,
        // ties in the search go to the earlier move. Mixed with the position
        // key so different positions draw independently, and stateless, so
        // the same inputs always draw the same order.
        let mut order: Vec<PlyMove> = legal.iter().copied().filter(|m| m.in_bounds()).collect();
        SplitMix64::new(((seed as u64) << 32) ^ pos.key()).shuffle(&mut order);

        self.searcher.reset();
        let limits = Limits {
            depth: level.depth_limit(),
            nodes: Some(node_budget as u64),
            exact_nodes: true,
            root_moves: Some(order.iter().map(|m| m.to_engine()).collect()),
            ..Default::default()
        };
        let result = self.searcher.think(&mut pos, &limits);

        let found = result
            .best_move
            .filter(|_| result.depth >= 1)
            .and_then(|m| legal.iter().position(|&l| l == PlyMove::from_engine(m)));
        match found {
            Some(i) => Decision {
                index: i as u32,
                searched: true,
                depth: result.depth,
                nodes: result.nodes,
                score: result.score,
            },
            None => Decision {
                nodes: result.nodes,
                ..unsearched(fallback_index(&pos, legal))
            },
        }
    }
}

/// The legal fallback when no search result is usable (a budget too small to
/// finish depth 1, or a list the engine does not recognise): a den entry, else
/// the capture of the most valuable piece, else index 0. Lowest index wins ties.
pub fn fallback_index(pos: &Position, legal: &[PlyMove]) -> u32 {
    let den = enemy_den(pos.side_to_move().index());
    let mover = pos.side_to_move();
    let mut best: Option<(i32, usize)> = None;
    for (i, m) in legal.iter().enumerate() {
        if !m.in_bounds() {
            continue;
        }
        let score = if m.dst == den {
            100
        } else {
            match pos.piece_at(m.dst) {
                Some(victim) if victim.color() != mover => victim.rank() as i32,
                _ => continue,
            }
        };
        if best.map_or(true, |(s, _)| score > s) {
            best = Some((score, i));
        }
    }
    best.map_or(0, |(_, i)| i as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::adjudicate::{apply, legal_moves};
    use crate::side::Side;

    fn opening_case() -> (Snapshot, Vec<PlyMove>) {
        let s = Snapshot::opening(Side::Red);
        let legal = legal_moves(&s.position().unwrap());
        (s, legal)
    }

    #[test]
    fn index_is_always_inside_the_list() {
        let (s, legal) = opening_case();
        for level in [Level::Easy, Level::Medium, Level::Hard] {
            for budget in [0u32, 1, 50, 1_000, 20_000] {
                let i = Policy::new().choose(&s, &legal, budget, level, 1);
                assert!((i as usize) < legal.len(), "{level:?} {budget}: {i}");
            }
        }
    }

    #[test]
    fn same_inputs_same_index_in_any_instance() {
        let (s, legal) = opening_case();
        let mut a = Policy::new();
        let first = a.choose(&s, &legal, 20_000, Level::Medium, 20261120);
        // Unrelated work in between must not matter.
        let s1 = apply(&s, legal[5]).unwrap();
        let l1 = legal_moves(&s1.position().unwrap());
        a.choose(&s1, &l1, 5_000, Level::Hard, 7);
        assert_eq!(a.choose(&s, &legal, 20_000, Level::Medium, 20261120), first);
        assert_eq!(
            Policy::new().choose(&s, &legal, 20_000, Level::Medium, 20261120),
            first
        );
    }

    #[test]
    fn the_budget_is_a_ceiling() {
        let (s, legal) = opening_case();
        for budget in [1_000u32, 5_000, 20_000] {
            let d = Policy::new().decide(&s, &legal, budget, Level::Hard, 3);
            assert!(d.nodes <= budget as u64, "{} > {budget}", d.nodes);
            assert!(d.searched);
        }
    }

    #[test]
    fn fallback_prefers_den_then_capture() {
        // Red cat on 2 can enter Blue's den at 3, or take the Blue rat on 1.
        let mut s = Snapshot::opening(Side::Red);
        s.board = vec![None; 63];
        s.board[2] = Some(crate::wire::WirePiece {
            owner: Side::Red,
            rank: 2,
        });
        s.board[1] = Some(crate::wire::WirePiece {
            owner: Side::Blue,
            rank: 1,
        });
        s.history.clear();
        let pos = s.position().unwrap();
        let legal = legal_moves(&pos);
        let i = fallback_index(&pos, &legal) as usize;
        assert_eq!(legal[i], PlyMove::new(2, 3));
        // With no budget at all the fallback is what is returned.
        let d = Policy::new().decide(&s, &legal, 0, Level::Hard, 0);
        assert!(!d.searched);
        assert_eq!(legal[d.index as usize], PlyMove::new(2, 3));
    }

    #[test]
    fn seeds_vary_play_without_breaking_determinism() {
        // The seed only breaks exact score ties at the root (it orders the root
        // list). Several opening moves tie, so different seeds do pick
        // different ones there; deeper in a game ties are rarer, by design --
        // the search, not the seed, decides.
        let (s, legal) = opening_case();
        let picks: std::collections::BTreeSet<u32> = (0..24)
            .map(|seed| Policy::new().choose(&s, &legal, 2_000, Level::Easy, seed))
            .collect();
        for seed in 0..16 {
            assert_eq!(
                Policy::new().choose(&s, &legal, 2_000, Level::Easy, seed),
                Policy::new().choose(&s, &legal, 2_000, Level::Easy, seed)
            );
        }
        assert!(
            picks.len() >= 2,
            "seeds never changed the opening choice: {picks:?}"
        );
    }
}
