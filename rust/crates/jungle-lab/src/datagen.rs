//! Self-play games, written out as training records.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Instant;

use jungle_core::position::Position;
use jungle_core::types::Color;
use jungle_engine::tactics::{den_status, DenStatus};
use jungle_engine::{is_mate_score, Limits, Searcher};

use crate::data::{append, Record};
use crate::matches::{outcome, random_opening, wander};
use crate::player::Spec;
use crate::rng::Rng;
use crate::{default_threads, Args};

/// One game in this many starts from a thinned board.
const THINNED_ONE_IN: usize = 4;

struct Counts {
    games: AtomicU64,
    positions: AtomicU64,
    /// Blue wins, draws, Black wins.
    results: [AtomicU64; 3],
}

pub fn run(mut args: Args) -> Result<(), String> {
    let spec = args.text("engine").unwrap_or_else(|| "new".into());
    let out = args.text("out").ok_or("--out is required")?;
    let nodes: u64 = args.number("nodes", 2_000)?;
    let target: u64 = args.number("positions", 1_000_000)?;
    let seed: u64 = args.number("seed", 1)?;
    let threads: usize = args.number("threads", default_threads())?;
    args.finish()?;
    let Spec::New { evaluator, params } = Spec::parse(&spec)? else {
        return Err("data comes from the new engine".into());
    };

    let counts = Counts {
        games: AtomicU64::new(0),
        positions: AtomicU64::new(0),
        results: Default::default(),
    };
    let file = Mutex::new(());
    let failure = Mutex::new(None);
    let started = Instant::now();
    std::thread::scope(|scope| {
        for t in 0..threads {
            let (evaluator, counts, file, failure, out) =
                (evaluator.clone(), &counts, &file, &failure, &out);
            scope.spawn(move || {
                let mut searcher = Searcher::new(evaluator, params, 16);
                let mut rng = Rng::new(seed.wrapping_mul(7919).wrapping_add(t as u64) << 20);
                let mut buffer = Vec::new();
                while counts.positions.load(Ordering::Relaxed) < target {
                    if let Some((records, winner)) = play(&mut searcher, &mut rng, nodes) {
                        counts.games.fetch_add(1, Ordering::Relaxed);
                        counts
                            .positions
                            .fetch_add(records.len() as u64, Ordering::Relaxed);
                        let i = winner.map_or(1, |w| 2 * w.index());
                        counts.results[i].fetch_add(1, Ordering::Relaxed);
                        buffer.extend(records);
                    }
                    if buffer.len() > 50_000 {
                        let _guard = file.lock().expect("file lock");
                        if let Err(e) = append(out, &buffer) {
                            *failure.lock().expect("failure lock") = Some(e);
                            return;
                        }
                        buffer.clear();
                        report(counts, started);
                    }
                }
                let _guard = file.lock().expect("file lock");
                if let Err(e) = append(out, &buffer) {
                    *failure.lock().expect("failure lock") = Some(e);
                }
            });
        }
    });
    report(&counts, started);
    match failure.into_inner().expect("failure lock") {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

fn report(c: &Counts, started: Instant) {
    let n = c.positions.load(Ordering::Relaxed);
    let r: Vec<u64> = c
        .results
        .iter()
        .map(|r| r.load(Ordering::Relaxed))
        .collect();
    println!(
        "{n} positions, {} games (+{} ={} -{}), {:.0}/s",
        c.games.load(Ordering::Relaxed),
        r[0],
        r[1],
        r[2],
        n as f64 / started.elapsed().as_secs_f64()
    );
}

/// The opening with one to six animals taken from each side, a few random moves
/// on: endings the full game reaches too rarely to learn from.
fn thinned_opening(rng: &mut Rng, plies: usize) -> Option<Position> {
    let mut board: Vec<char> = Position::startpos().to_board_string().chars().collect();
    for side in [char::is_ascii_uppercase, char::is_ascii_lowercase] {
        for _ in 0..1 + rng.below(6) {
            let squares: Vec<usize> = (0..board.len()).filter(|&i| side(&board[i])).collect();
            board[squares[rng.below(squares.len())]] = '.';
        }
    }
    let pos = Position::from_board_string(&board.into_iter().collect::<String>()).ok()?;
    wander(pos, rng, plies)
}

/// One self-play game from a random opening. `None` if the opening was already
/// lopsided.
fn play(
    searcher: &mut Searcher,
    rng: &mut Rng,
    nodes: u64,
) -> Option<(Vec<Record>, Option<Color>)> {
    let mut plies = 4 + rng.below(10);
    let mut pos = if rng.below(THINNED_ONE_IN) == 0 {
        plies += 8;
        thinned_opening(rng, plies)?
    } else {
        random_opening(rng, plies)?
    };
    searcher.reset();
    let mut records: Vec<Record> = Vec::with_capacity(128);
    let mut ply = plies;
    let winner = loop {
        if let Some(result) = outcome(&pos) {
            break result;
        }
        let r = searcher.think(&mut pos, &Limits::nodes(nodes));
        let mv = r.best_move?;
        if ply == plies && r.score.abs() > 600 {
            return None;
        }
        // A proven result ends the game: it will be played out as proven.
        if is_mate_score(r.score) {
            let us = pos.side_to_move();
            break Some(if r.score > 0 { us } else { us.flip() });
        }
        // Keep what the evaluation will be asked about: quiet positions with
        // no den race to settle.
        let quiet = pos.piece_at(mv.to()).is_none();
        if quiet && r.depth > 1 && den_status(&pos) == DenStatus::Quiet {
            records.push(Record::new(&pos, r.score, mv, ply));
        }
        pos.make(mv);
        ply += 1;
    };
    for r in records.iter_mut() {
        r.result = match winner {
            None => 1,
            Some(w) if w.index() == r.stm as usize => 2,
            Some(_) => 0,
        };
    }
    Some((records, winner))
}
