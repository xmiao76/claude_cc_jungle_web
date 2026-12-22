//! Tune search constants by simultaneous perturbation (SPSA).
//!
//! Each iteration nudges every chosen constant up or down by its own step at
//! once, plays the two versions against each other from one opening with sides
//! swapped, and moves the constants a little towards the winner. No single
//! result means anything; thousands of them drift the right way. The outcome is
//! a *candidate*, to be confirmed with `jungle-lab match` like any other change.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Instant;

use jungle_core::types::Color;
use jungle_engine::params::Tunable;
use jungle_engine::{Evaluator, Params};

use crate::matches::{opening, play, Budget};
use crate::player::{Player, Spec};
use crate::rng::Rng;
use crate::{default_threads, Args};

/// Decay exponents and offset recommended by Spall, as fishtest uses them.
const ALPHA: f64 = 0.602;
const GAMMA: f64 = 0.101;
/// Learning rate at the last iteration, relative to the squared step, unless
/// `--rate` says otherwise. Suits some ten thousand iterations; use less with
/// more.
const FINAL_RATE: f64 = 0.02;
/// The perturbation at the last iteration, as a share of the range.
const FINAL_STEP: f64 = 1.0 / 16.0;

struct Dial {
    tunable: Tunable,
    value: f64,
    step_end: f64,
}

impl Dial {
    fn clamp(&self, v: f64) -> f64 {
        v.clamp(self.tunable.min as f64, self.tunable.max as f64)
    }
}

fn dials(names: &str, start: &Params) -> Result<Vec<Dial>, String> {
    let chosen: Vec<&Tunable> = if names == "all" {
        Params::TUNABLES.iter().collect()
    } else {
        names
            .split(',')
            .map(|n| {
                Params::TUNABLES
                    .iter()
                    .find(|t| t.name == n)
                    .ok_or_else(|| format!("no parameter {n:?}"))
            })
            .collect::<Result<_, _>>()?
    };
    Ok(chosen
        .into_iter()
        .map(|t| Dial {
            tunable: *t,
            value: start.get(t.name).unwrap_or(t.default) as f64,
            step_end: ((t.max - t.min) as f64 * FINAL_STEP).max(0.6),
        })
        .collect())
}

fn with(base: &Params, dials: &[Dial], values: &[f64], rng: &mut Rng) -> Params {
    let mut p = *base;
    for (d, v) in dials.iter().zip(values) {
        // Round at random, so a step below one unit still has an effect.
        p.set(d.tunable.name, d.clamp((v + rng.unit()).floor()) as i32);
    }
    p
}

pub fn run(mut args: Args) -> Result<(), String> {
    let engine = args.text("engine").unwrap_or_else(|| "new".into());
    let names = args.text("params").unwrap_or_else(|| "all".into());
    let nodes: u64 = args.number("nodes", 5_000)?;
    let iterations: usize = args.number("iterations", 5_000)?;
    let threads: usize = args.number("threads", default_threads())?;
    let seed: u64 = args.number("seed", 1)?;
    let rate: f64 = args.number("rate", FINAL_RATE)?;
    args.finish()?;

    let Spec::New {
        evaluator,
        params: base,
    } = Spec::parse(&engine)?
    else {
        return Err("only the new engine has parameters".into());
    };
    let state = Mutex::new(dials(&names, &base)?);
    let next = AtomicUsize::new(0);
    let started = Instant::now();
    std::thread::scope(|scope| {
        for _ in 0..threads {
            scope.spawn(|| loop {
                let k = next.fetch_add(1, Ordering::Relaxed);
                if k >= iterations {
                    return;
                }
                let mut rng = Rng::new(seed.wrapping_mul(7_919_003).wrapping_add(k as u64));
                let schedule = Schedule {
                    k,
                    iterations,
                    rate,
                };
                iterate(&state, &evaluator, &base, nodes, &schedule, &mut rng);
                if (k + 1) % (iterations / 20).max(1) == 0 {
                    let line = report(&state.lock().expect("spsa state"));
                    println!(
                        "{:>6}  {:>5.0} s  {line}",
                        k + 1,
                        started.elapsed().as_secs_f64()
                    );
                }
            });
        }
    });
    println!("{}", report(&state.lock().expect("spsa state")));
    Ok(())
}

/// Where an iteration stands in the run, and how fast the run learns.
struct Schedule {
    k: usize,
    iterations: usize,
    rate: f64,
}

fn iterate(
    state: &Mutex<Vec<Dial>>,
    evaluator: &Evaluator,
    base: &Params,
    nodes: u64,
    schedule: &Schedule,
    rng: &mut Rng,
) {
    let k = schedule.k;
    let n = schedule.iterations as f64;
    let offset = n * 0.1;
    let step_scale = (n / (k as f64 + 1.0)).powf(GAMMA);
    let rate_scale = ((offset + n) / (offset + k as f64 + 1.0)).powf(ALPHA);

    let (up, down, signs) = {
        let dials = state.lock().expect("spsa state");
        let signs: Vec<f64> = dials
            .iter()
            .map(|_| if rng.next() >> 63 == 1 { 1.0 } else { -1.0 })
            .collect();
        let shifted = |direction: f64| -> Vec<f64> {
            dials
                .iter()
                .zip(&signs)
                .map(|(d, s)| d.clamp(d.value + direction * s * d.step_end * step_scale))
                .collect()
        };
        let (up, down) = (shifted(1.0), shifted(-1.0));
        (
            with(base, &dials, &up, rng),
            with(base, &dials, &down, rng),
            signs,
        )
    };
    let player = |params| -> Player {
        Spec::New {
            evaluator: evaluator.clone(),
            params,
        }
        .player()
    };
    let (mut a, mut b) = (player(up), player(down));
    let start = opening(rng, 6 + k % 2);
    let budgets = [Budget::Nodes(nodes); 2];
    let points = |r: Option<Color>, side: Color| match r {
        None => 0.0,
        Some(w) if w == side => 1.0,
        Some(_) => -1.0,
    };
    let result = points(play(start.clone(), &mut a, &mut b, budgets), Color::Blue)
        + points(play(start, &mut b, &mut a, budgets), Color::Black);
    if result == 0.0 {
        return;
    }
    let mut dials = state.lock().expect("spsa state");
    for (d, s) in dials.iter_mut().zip(&signs) {
        // rate * c_end^2 / c_k, with c_k = c_end * step_scale.
        let gain = schedule.rate * rate_scale * d.step_end / step_scale;
        d.value = d.clamp(d.value + gain * result * s);
    }
}

fn report(dials: &[Dial]) -> String {
    dials
        .iter()
        .map(|d| format!("{}={}", d.tunable.name, d.value.round() as i32))
        .collect::<Vec<_>>()
        .join(",")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dials_start_where_the_engine_is_and_stay_in_range() {
        let base = Params::default();
        let mut all = dials("all", &base).unwrap();
        assert_eq!(all.len(), Params::TUNABLES.len());
        let mut rng = Rng::new(4);
        let same: Vec<f64> = all.iter().map(|d| d.value).collect();
        assert_eq!(with(&base, &all, &same, &mut rng), base);
        all[0].value = 1e9;
        let far = vec![1e9; all.len()];
        let p = with(&base, &all, &far, &mut rng);
        for t in Params::TUNABLES {
            assert_eq!(p.get(t.name), Some(t.max), "{}", t.name);
        }
        assert!(dials("nonsense", &base).is_err());
    }
}
