//! Transposition table: a flat array of four-entry buckets of plain data.

use jungle_core::types::Move;

use crate::score::{from_table, to_table};

#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
#[repr(u8)]
pub enum Bound {
    #[default]
    None = 0,
    Exact = 1,
    /// The true score is at least this.
    Lower = 2,
    /// The true score is at most this.
    Upper = 3,
}

const BUCKET: usize = 4;
const GENERATIONS: u8 = 64;

#[derive(Clone, Copy, Default)]
struct Entry {
    key: u32,
    mv: u16,
    score: i16,
    eval: i16,
    depth: i8,
    bound: Bound,
    generation: u8,
}

pub struct Hit {
    pub mv: Option<Move>,
    pub score: i32,
    pub eval: i32,
    pub depth: i32,
    pub bound: Bound,
}

pub struct TranspositionTable {
    buckets: Vec<[Entry; BUCKET]>,
    generation: u8,
}

/// The table size, as `log2` of its entries, for a search of `nodes` from an
/// empty table: at least two entries a node, within 256 KiB to 16 MiB. A pure
/// function of the budget, because the table's size affects what is found.
pub fn log2_for(nodes: u64) -> u32 {
    let wanted = nodes.saturating_mul(2);
    (u64::BITS - wanted.leading_zeros()).clamp(14, 20)
}

impl TranspositionTable {
    /// A table of `2^log2_entries` entries (16 bytes each).
    pub fn new(log2_entries: u32) -> TranspositionTable {
        TranspositionTable {
            buckets: vec![[Entry::default(); BUCKET]; 1 << log2_entries.saturating_sub(2)],
            generation: 0,
        }
    }

    pub fn log2_entries(&self) -> u32 {
        self.buckets.len().trailing_zeros() + 2
    }

    pub fn clear(&mut self) {
        self.buckets.fill([Entry::default(); BUCKET]);
        self.generation = 0;
    }

    /// Start a new search: older entries become the first to be evicted.
    pub fn new_generation(&mut self) {
        self.generation = (self.generation + 1) % GENERATIONS;
    }

    #[inline(always)]
    fn index(&self, key: u64) -> usize {
        key as usize & (self.buckets.len() - 1)
    }

    pub fn probe(&self, key: u64, ply: i32) -> Option<Hit> {
        let want = (key >> 32) as u32;
        self.buckets[self.index(key)]
            .iter()
            .find(|e| e.bound != Bound::None && e.key == want)
            .map(|e| Hit {
                mv: (e.mv != 0).then_some(Move(e.mv)),
                score: from_table(e.score as i32, ply),
                eval: e.eval as i32,
                depth: e.depth as i32,
                bound: e.bound,
            })
    }

    #[allow(clippy::too_many_arguments)]
    pub fn store(
        &mut self,
        key: u64,
        mv: Option<Move>,
        score: i32,
        eval: i32,
        depth: i32,
        bound: Bound,
        ply: i32,
    ) {
        let want = (key >> 32) as u32;
        let generation = self.generation;
        let i = self.index(key);
        let bucket = &mut self.buckets[i];

        let worth = |e: &Entry| -> i32 {
            if e.bound == Bound::None {
                return i32::MIN;
            }
            let age = (generation + GENERATIONS - e.generation) % GENERATIONS;
            e.depth as i32 - 8 * age as i32
        };
        let slot = match bucket
            .iter()
            .position(|e| e.bound != Bound::None && e.key == want)
        {
            Some(slot) => {
                let e = &bucket[slot];
                // A clearly deeper result for the same position is kept, unless
                // the new one is exact.
                if e.generation == generation && e.depth as i32 > depth + 3 && bound != Bound::Exact
                {
                    return;
                }
                slot
            }
            None => (0..BUCKET).min_by_key(|&s| worth(&bucket[s])).unwrap_or(0),
        };
        let old = bucket[slot];
        bucket[slot] = Entry {
            key: want,
            // Never lose a known move to a result that did not produce one.
            mv: match mv {
                Some(m) => m.0,
                None if old.key == want => old.mv,
                None => 0,
            },
            score: to_table(score, ply) as i16,
            eval: eval as i16,
            depth: depth.clamp(-1, i8::MAX as i32) as i8,
            bound,
            generation,
        };
    }

    /// Slots used by this search, per mille, sampled.
    pub fn hashfull(&self) -> usize {
        let sample = self.buckets.len().min(250);
        let used: usize = self.buckets[..sample]
            .iter()
            .flatten()
            .filter(|e| e.bound != Bound::None && e.generation == self.generation)
            .count();
        used * 1000 / (sample * BUCKET)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::score::{mate_in, EVAL_NONE};

    #[test]
    fn an_entry_is_sixteen_bytes() {
        assert_eq!(std::mem::size_of::<Entry>(), 16);
    }

    #[test]
    fn stores_and_finds_with_mate_scores_rebased() {
        let mut tt = TranspositionTable::new(10);
        assert_eq!(tt.log2_entries(), 10);
        tt.store(
            0xABCD_0000_1234,
            Some(Move(77)),
            mate_in(9),
            EVAL_NONE,
            6,
            Bound::Lower,
            4,
        );
        let hit = tt.probe(0xABCD_0000_1234, 2).unwrap();
        // Five plies from the node, whatever ply it is read back at.
        assert_eq!(hit.score, mate_in(7));
        assert_eq!(
            (hit.mv, hit.depth, hit.eval),
            (Some(Move(77)), 6, EVAL_NONE)
        );
        assert!(tt.probe(0xABCE_0000_1234, 2).is_none());
    }

    #[test]
    fn a_result_without_a_move_keeps_the_known_one() {
        let mut tt = TranspositionTable::new(10);
        tt.store(42 << 32, Some(Move(5)), 10, 0, 3, Bound::Exact, 0);
        tt.store(42 << 32, None, -10, 0, 4, Bound::Upper, 0);
        assert_eq!(tt.probe(42 << 32, 0).unwrap().mv, Some(Move(5)));
    }

    #[test]
    fn shallow_and_stale_entries_go_first() {
        let mut tt = TranspositionTable::new(4);
        for (i, depth) in [9, 2, 8, 7].into_iter().enumerate() {
            tt.store((i as u64 + 1) << 32, None, 0, 0, depth, Bound::Exact, 0);
        }
        tt.store(99 << 32, None, 0, 0, 5, Bound::Exact, 0);
        assert!(
            tt.probe(2 << 32, 0).is_none(),
            "the depth-2 entry should be evicted"
        );
        assert!(tt.probe(1 << 32, 0).is_some());
        tt.new_generation();
        tt.new_generation();
        tt.store(98 << 32, None, 0, 0, 1, Bound::Exact, 0);
        assert!(tt.probe(98 << 32, 0).is_some());
    }
}
