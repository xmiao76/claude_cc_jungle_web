//! `choose-move` decisions pinned against the 3.1.0 engine.
//!
//! 4.0.0 rebuilt how a snapshot becomes the searched position (a rewind of the
//! no-capture window instead of a replay from the opening) so that synthetic
//! positions carry repetition keys too. For real games that must change
//! nothing: the search reads history only through the window-bounded
//! repetition check, and the seed mixes in the position key. These vectors were
//! recorded with the 3.1.0 code and every one must still hold.
//!
//! The samples come from seeded random games, a third of whose moves undo the
//! mover's previous move, so many snapshots carry repeated positions in their
//! history. No sample is a position that has occurred three times: under
//! `desktop-jungle-v2` that position is terminal and is never searched.
//!
//! Regenerate (only when a strength change is *meant* to change decisions):
//! `JUNGLE_WRITE_CHOOSE_BASELINE=1 cargo test --release -p jungle-game --test choose_baseline`

use std::collections::HashMap;

use jungle_core::position::Position;
use jungle_game::adjudicate::legal_moves;
use jungle_game::rng::SplitMix64;
use jungle_game::wire::board_of;
use jungle_game::{Level, Phase, PlyMove, Policy, Side, Snapshot};
use serde_json::{json, Value};

const FIXTURE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/choose-baseline.json"
);
const GAMES: u64 = 40;
const MAX_PLIES: usize = 160;
const SAMPLE_EVERY: usize = 7;

/// The snapshot a referee would hand over after `history`, built by replaying
/// the moves on a bare `Position` -- independent of the adjudication code under
/// test.
fn snapshot_of(first: Side, history: &[PlyMove]) -> Snapshot {
    let mut pos = Position::startpos_with(first.color());
    for m in history {
        pos.make(m.to_engine());
    }
    Snapshot {
        rev: history.len() as u32,
        board: board_of(&pos),
        first_side: first,
        to_play: Side::from_color(pos.side_to_move()),
        history: history.to_vec(),
        no_capture_plies: pos.halfmove_clock() as u32,
        status: Phase::Playing,
        winner: None,
        reason: String::new(),
    }
}

fn level_name(l: Level) -> &'static str {
    l.name()
}

fn level_of(name: &str) -> Level {
    match name {
        "easy" => Level::Easy,
        "hard" => Level::Hard,
        _ => Level::Medium,
    }
}

/// Seeded games, sampled every few plies: `(first side, history)`.
fn sample_games() -> Vec<(Side, Vec<PlyMove>)> {
    let mut rng = SplitMix64::new(20261128);
    let mut samples = Vec::new();
    for g in 0..GAMES {
        let first = if g % 2 == 0 { Side::Red } else { Side::Blue };
        let mut pos = Position::startpos_with(first.color());
        let mut history: Vec<PlyMove> = Vec::new();
        let mut seen: HashMap<u64, u32> = HashMap::new();
        *seen.entry(pos.key()).or_default() += 1;
        while history.len() < MAX_PLIES && !pos.is_terminal() {
            let legal = legal_moves(&pos);
            if legal.is_empty() {
                break;
            }
            // A third of the time, step straight back: the source of repeats.
            let back = (history.len() >= 2)
                .then(|| {
                    let m = history[history.len() - 2];
                    PlyMove::new(m.dst, m.src)
                })
                .filter(|m| legal.contains(m));
            let m = match back {
                Some(b) if rng.below(3) == 0 => b,
                _ => legal[rng.below(legal.len() as u64) as usize],
            };
            pos.make(m.to_engine());
            history.push(m);
            let count = seen.entry(pos.key()).or_default();
            *count += 1;
            if *count >= 3 || pos.is_terminal() {
                break; // terminal under desktop-jungle-v2: never searched
            }
            if history.len() % SAMPLE_EVERY == 3 {
                samples.push((first, history.clone()));
            }
        }
    }
    samples
}

/// The decisions asked of each sample: every level, small budgets (the
/// vectors pin behaviour, not strength), seeds drawn per sample.
fn checks_for(rng: &mut SplitMix64) -> Vec<(Level, u32, u32)> {
    vec![
        (Level::Easy, 1_500, rng.next_u64() as u32),
        (Level::Medium, 3_000, rng.next_u64() as u32),
        (Level::Hard, 8_000, rng.next_u64() as u32),
    ]
}

fn write_baseline() {
    let mut rng = SplitMix64::new(7);
    let mut policy = Policy::new();
    let mut out = Vec::new();
    for (first, history) in sample_games() {
        let snap = snapshot_of(first, &history);
        let legal = legal_moves(&snap.position().unwrap());
        let checks: Vec<Value> = checks_for(&mut rng)
            .into_iter()
            .map(|(level, budget, seed)| {
                let index = policy.choose(&snap, &legal, budget, level, seed);
                json!({"level": level_name(level), "budget": budget, "seed": seed, "index": index})
            })
            .collect();
        out.push(json!({
            "first": first.name(),
            "history": history.iter().map(|m| [m.src, m.dst]).collect::<Vec<_>>(),
            "checks": checks,
        }));
    }
    // One sample per line: the file stays small and diffs stay readable.
    let comment =
        "choose-move decisions recorded with the 3.1.0 engine; see tests/choose_baseline.rs";
    let samples: Vec<String> = out.iter().map(|s| s.to_string()).collect();
    let text = format!(
        "{{\n  \"_comment\": {},\n  \"samples\": [\n{}\n  ]\n}}\n",
        Value::from(comment),
        samples.join(",\n")
    );
    std::fs::create_dir_all(std::path::Path::new(FIXTURE).parent().unwrap()).unwrap();
    std::fs::write(FIXTURE, text).unwrap();
}

#[test]
fn policy_matches_3_1_0() {
    if std::env::var_os("JUNGLE_WRITE_CHOOSE_BASELINE").is_some() {
        write_baseline();
    }
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
    let samples = doc["samples"].as_array().unwrap();
    assert!(samples.len() >= 150, "only {} samples", samples.len());
    let mut policy = Policy::new();
    let mut checked = 0;
    for s in samples {
        let first = Side::parse(s["first"].as_str().unwrap()).unwrap();
        let history: Vec<PlyMove> = s["history"]
            .as_array()
            .unwrap()
            .iter()
            .map(|m| PlyMove::new(m[0].as_u64().unwrap() as u8, m[1].as_u64().unwrap() as u8))
            .collect();
        let snap = snapshot_of(first, &history);
        let legal = legal_moves(&snap.position().unwrap());
        for c in s["checks"].as_array().unwrap() {
            let level = level_of(c["level"].as_str().unwrap());
            let budget = c["budget"].as_u64().unwrap() as u32;
            let seed = c["seed"].as_u64().unwrap() as u32;
            let want = c["index"].as_u64().unwrap() as u32;
            let got = policy.choose(&snap, &legal, budget, level, seed);
            assert_eq!(
                got,
                want,
                "{first:?} after {} plies, {level:?} {budget} nodes seed {seed}",
                history.len()
            );
            checked += 1;
        }
    }
    assert!(checked >= 450, "only {checked} decisions checked");
}
