//! Head-to-head matches: colour-swapped pairs from random openings, under the
//! Arena's rules and with a clean slate before every move.
//!
//! Statistics are over *pairs*. A pair's two games share an opening, so they
//! are not independent, and counting them as if they were gives intervals that
//! are too wide or too narrow depending on how decisive the opening was.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

use jungle_core::position::Position;
use jungle_core::types::Color;

use crate::player::{Player, Spec};
use crate::rng::Rng;

#[derive(Clone, Copy)]
pub enum Budget {
    Nodes(u64),
    Millis(u64),
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Tally {
    pub wins: u32,
    pub draws: u32,
    pub losses: u32,
    /// Finished pairs by A's points in half-points: 0, 1/2, 1, 3/2, 2.
    pub pairs: [u32; 5],
}

pub fn elo(score: f64) -> f64 {
    let s = score.clamp(1e-3, 1.0 - 1e-3);
    -400.0 * (1.0 / s - 1.0).log10()
}

impl Tally {
    pub fn games(&self) -> u32 {
        self.wins + self.draws + self.losses
    }

    /// Mean score per game and its standard error, from the pair scores.
    pub fn estimate(&self) -> (f64, f64) {
        let n: u32 = self.pairs.iter().sum();
        if n == 0 {
            return (0.5, 0.5);
        }
        let n = n as f64;
        let points = |i: usize| i as f64 / 4.0;
        let mean = self
            .pairs
            .iter()
            .enumerate()
            .map(|(i, &c)| points(i) * c as f64)
            .sum::<f64>()
            / n;
        let var = self
            .pairs
            .iter()
            .enumerate()
            .map(|(i, &c)| (points(i) - mean).powi(2) * c as f64)
            .sum::<f64>()
            / n;
        (mean, (var / n).sqrt())
    }

    /// Elo with its 95% interval.
    pub fn elo(&self) -> (f64, f64, f64) {
        let (mean, err) = self.estimate();
        (elo(mean), elo(mean - 1.96 * err), elo(mean + 1.96 * err))
    }

    /// Log-likelihood ratio of `elo1` over `elo0`, by the normal approximation
    /// on pair scores.
    pub fn llr(&self, elo0: f64, elo1: f64) -> f64 {
        let (mean, err) = self.estimate();
        if err <= 0.0 {
            return 0.0;
        }
        let expected = |e: f64| 1.0 / (1.0 + 10f64.powf(-e / 400.0));
        let (s0, s1) = (expected(elo0), expected(elo1));
        (s1 - s0) * (2.0 * mean - s0 - s1) / (2.0 * err * err)
    }

    pub fn line(&self) -> String {
        let (e, lo, hi) = self.elo();
        format!(
            "{:>5} games  +{} ={} -{}  {:.1}%  Elo {e:+.0} [{lo:+.0}, {hi:+.0}]  pairs {:?}",
            self.games(),
            self.wins,
            self.draws,
            self.losses,
            self.estimate().0 * 100.0,
            self.pairs
        )
    }
}

/// `plies` random legal plies from the opening. `None` if that ended the game
/// or handed one side an immediate den entry.
pub fn random_opening(rng: &mut Rng, plies: usize) -> Option<Position> {
    wander(Position::startpos(), rng, plies)
}

/// `plies` random legal moves on from `pos`.
pub fn wander(mut pos: Position, rng: &mut Rng, plies: usize) -> Option<Position> {
    for _ in 0..plies {
        let moves = jungle_core::generate(&pos);
        if moves.is_empty() || pos.result().is_some() {
            return None;
        }
        pos.make(moves[rng.below(moves.len())]);
    }
    (!pos.is_terminal()).then_some(pos)
}

/// The first playable random opening this stream yields.
pub fn opening(rng: &mut Rng, plies: usize) -> Position {
    loop {
        if let Some(p) = random_opening(rng, plies) {
            return p;
        }
    }
}

/// Is the game over at this position, and who won?
pub fn outcome(pos: &Position) -> Option<Option<Color>> {
    if let Some(w) = pos.winner() {
        return Some(Some(w));
    }
    if pos.repetitions() >= 3 || pos.is_fifty_move_draw() {
        return Some(None);
    }
    None
}

pub fn play(
    mut pos: Position,
    bottom: &mut Player,
    top: &mut Player,
    budgets: [Budget; 2],
) -> Option<Color> {
    // Timed play keeps its tables from move to move, but never between games.
    bottom.reset();
    top.reset();
    loop {
        if let Some(result) = outcome(&pos) {
            return result;
        }
        let i = pos.side_to_move().index();
        let player = if i == 0 { &mut *bottom } else { &mut *top };
        let choice = match budgets[i] {
            Budget::Nodes(n) => player.choose(&mut pos, n),
            Budget::Millis(ms) => player.choose_timed(&mut pos, ms),
        };
        pos.make(choice.expect("a live position has a move").0);
    }
}

pub struct Config {
    pub a: Spec,
    pub b: Spec,
    pub budget_a: Budget,
    pub budget_b: Budget,
    pub pairs: usize,
    pub plies: usize,
    pub seed: u64,
    pub threads: usize,
    /// Stop early once the evidence between these two Elo values is decisive.
    pub sprt: Option<(f64, f64)>,
}

/// Bounds for error rates of 5% both ways.
const SPRT_BOUND: f64 = 2.944;

pub fn run(cfg: &Config, progress: impl Fn(&Tally) + Sync) -> Tally {
    let next = AtomicUsize::new(0);
    let done = AtomicBool::new(false);
    let tally = Mutex::new(Tally::default());
    std::thread::scope(|scope| {
        for _ in 0..cfg.threads.max(1) {
            scope.spawn(|| {
                let mut a = cfg.a.player();
                let mut b = cfg.b.player();
                while !done.load(Ordering::Relaxed) {
                    let pair = next.fetch_add(1, Ordering::Relaxed);
                    if pair >= cfg.pairs {
                        return;
                    }
                    let mut rng =
                        Rng::new(cfg.seed.wrapping_mul(1_000_003).wrapping_add(pair as u64));
                    // Half the openings one ply longer, so both sides get to
                    // move first from them.
                    let start = opening(&mut rng, cfg.plies + pair % 2);
                    let first = play(start.clone(), &mut a, &mut b, [cfg.budget_a, cfg.budget_b]);
                    let second = play(start, &mut b, &mut a, [cfg.budget_b, cfg.budget_a]);
                    let half_points = |r: Option<Color>, a_side: Color| match r {
                        None => 1,
                        Some(w) if w == a_side => 2,
                        Some(_) => 0,
                    };
                    let scores = [
                        half_points(first, Color::Blue),
                        half_points(second, Color::Black),
                    ];
                    let snapshot = {
                        let mut t = tally.lock().expect("tally lock");
                        for s in scores {
                            match s {
                                2 => t.wins += 1,
                                1 => t.draws += 1,
                                _ => t.losses += 1,
                            }
                        }
                        t.pairs[(scores[0] + scores[1]) as usize] += 1;
                        *t
                    };
                    progress(&snapshot);
                    if let Some((e0, e1)) = cfg.sprt {
                        if snapshot.games() >= 200 && snapshot.llr(e0, e1).abs() >= SPRT_BOUND {
                            done.store(true, Ordering::Relaxed);
                        }
                    }
                }
            });
        }
    });
    tally.into_inner().expect("tally lock")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_engine_scores_even_against_itself() {
        let spec = Spec::parse("new@hce").unwrap();
        let t = run(
            &Config {
                a: spec.clone(),
                b: spec,
                budget_a: Budget::Nodes(500),
                budget_b: Budget::Nodes(500),
                pairs: 20,
                plies: 6,
                seed: 3,
                threads: 4,
                sprt: None,
            },
            |_| {},
        );
        // Deterministic players: every pair must split exactly.
        assert_eq!(t.pairs, [0, 0, 20, 0, 0]);
    }

    #[test]
    fn the_likelihood_ratio_points_the_right_way() {
        let ahead = Tally {
            wins: 120,
            draws: 40,
            losses: 40,
            pairs: [5, 10, 20, 25, 40],
        };
        assert!(ahead.llr(0.0, 5.0) > 0.0);
        let behind = Tally {
            wins: 40,
            draws: 40,
            losses: 120,
            pairs: [40, 25, 20, 10, 5],
        };
        assert!(behind.llr(0.0, 5.0) < 0.0);
        assert!((elo(0.75) - 190.848).abs() < 0.01);
    }
}
