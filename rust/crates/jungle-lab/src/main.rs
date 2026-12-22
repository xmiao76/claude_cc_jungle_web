//! The strength lab. Native, offline, and never shipped.
//!
//! ```text
//! jungle-lab match --a new --b v4 --nodes 20000 --pairs 1000 [--sprt 0:5]
//! jungle-lab bench [spec] [nodes]
//! jungle-lab datagen --out data.bin --positions 10000000 [--engine new@hce] [--nodes 2000]
//! jungle-lab train --data a.bin,b.bin --out net.jnn [--width 256] [--epochs 20]
//! jungle-lab spsa --params all|a,b,c [--engine new] [--nodes 5000] [--iterations 5000] [--rate 0.02]
//! ```

mod data;
mod datagen;
mod matches;
mod player;
mod rng;
mod spsa;
mod train;

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Instant;

use jungle_core::position::Position;
use matches::{Budget, Config};
use player::Spec;

type Outcome = Result<(), String>;

/// `--name value` pairs, each used once.
pub struct Args(Vec<(String, String)>);

impl Args {
    fn parse(argv: &[String]) -> Result<Args, String> {
        let mut out = Vec::new();
        let mut it = argv.iter();
        while let Some(k) = it.next() {
            let name = k
                .strip_prefix("--")
                .ok_or_else(|| format!("unexpected {k:?}"))?;
            let v = it.next().ok_or_else(|| format!("{k} needs a value"))?;
            out.push((name.to_string(), v.clone()));
        }
        Ok(Args(out))
    }

    pub fn text(&mut self, name: &str) -> Option<String> {
        let i = self.0.iter().position(|(k, _)| k == name)?;
        Some(self.0.remove(i).1)
    }

    pub fn number<T: std::str::FromStr>(&mut self, name: &str, default: T) -> Result<T, String> {
        match self.text(name) {
            None => Ok(default),
            Some(v) => v.parse().map_err(|_| format!("bad --{name} {v:?}")),
        }
    }

    pub fn finish(self) -> Outcome {
        match self.0.first() {
            None => Ok(()),
            Some((k, _)) => Err(format!("unknown option --{k}")),
        }
    }
}

pub fn default_threads() -> usize {
    std::thread::available_parallelism().map_or(4, |n| n.get())
}

fn run_match(mut args: Args) -> Outcome {
    let a = args.text("a").unwrap_or_else(|| "new".into());
    let b = args.text("b").unwrap_or_else(|| "v4".into());
    let nodes: u64 = args.number("nodes", 20_000)?;
    let nodes_b: u64 = args.number("nodes-b", nodes)?;
    let ms: u64 = args.number("movetime", 0)?;
    let sprt = match args.text("sprt") {
        None => None,
        Some(s) => {
            let (x, y) = s.split_once(':').ok_or("--sprt wants elo0:elo1")?;
            Some((
                x.parse().map_err(|_| "bad --sprt")?,
                y.parse().map_err(|_| "bad --sprt")?,
            ))
        }
    };
    let cfg = Config {
        a: Spec::parse(&a)?,
        b: Spec::parse(&b)?,
        budget_a: if ms > 0 {
            Budget::Millis(ms)
        } else {
            Budget::Nodes(nodes)
        },
        budget_b: if ms > 0 {
            Budget::Millis(ms)
        } else {
            Budget::Nodes(nodes_b)
        },
        pairs: args.number("pairs", 500)?,
        plies: args.number("plies", 6)?,
        seed: args.number("seed", 1)?,
        threads: args.number("threads", default_threads())?,
        sprt,
    };
    args.finish()?;
    println!("A = {a}\nB = {b}");
    let started = Instant::now();
    let shown = AtomicU32::new(0);
    let t = matches::run(&cfg, |t| {
        let step = t.games() / 200;
        if step > shown.fetch_max(step, Ordering::Relaxed) {
            println!("  {}", t.line());
        }
    });
    println!("{}  ({:.0} s)", t.line(), started.elapsed().as_secs_f64());
    if let Some((e0, e1)) = cfg.sprt {
        println!("LLR {:+.2} for {e1} over {e0} Elo", t.llr(e0, e1));
    }
    Ok(())
}

const BENCH: [&str; 5] = [
    "g.....f.b...c..a.e.d.h....................H.D.E.A.B...C.F.....G",
    "g.....f.......a.e.d.h.....................H.D.E.A.......F.....G",
    "g....b..c....fae...dh.....................H.D.E..B....CA..F...G",
    "g....f.c....bh..ed....a...................HD...EA.FB..C......G.",
    ".......g.............h...f............F.......G....H...........",
];

fn bench(argv: &[String]) -> Outcome {
    let spec = Spec::parse(argv.first().map_or("new", |s| s.as_str()))?;
    let nodes: u64 = argv
        .get(1)
        .map_or(Ok(1_000_000), |s| s.parse())
        .map_err(|_| "bad node count")?;
    let Spec::New { evaluator, params } = spec else {
        return Err("bench runs the new engine".into());
    };
    let (mut total, mut seconds) = (0, 0.0);
    for board in BENCH {
        let mut pos = Position::from_board_string(board)?;
        let mut s = jungle_engine::Searcher::new(evaluator.clone(), params, 20);
        let started = Instant::now();
        let r = s.think(&mut pos, &jungle_engine::Limits::nodes(nodes));
        let dt = started.elapsed().as_secs_f64();
        println!(
            "{board}  depth {:>3}/{:<3} score {:>6}  {:?}  {:>8.0} nps",
            r.depth,
            r.seldepth,
            r.score,
            r.best_move.map(|m| m.to_string()),
            r.nodes as f64 / dt
        );
        total += r.nodes;
        seconds += dt;
    }
    println!("{total} nodes, {:.0} nps", total as f64 / seconds);
    Ok(())
}

fn main() {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    let rest = argv.get(1..).unwrap_or(&[]);
    let result = match argv.first().map(String::as_str) {
        Some("match") => Args::parse(rest).and_then(run_match),
        Some("bench") => bench(rest),
        Some("datagen") => Args::parse(rest).and_then(datagen::run),
        Some("train") => Args::parse(rest).and_then(train::run),
        Some("spsa") => Args::parse(rest).and_then(spsa::run),
        _ => Err("usage: jungle-lab <match | bench | datagen | train | spsa> [options]; see the module docs".into()),
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(2);
    }
}
