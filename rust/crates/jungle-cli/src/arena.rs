//! `choose` and `walk`: the native half of the cross-build parity tests.
//!
//! * `jungle choose` reads JSON lines on stdin -- `{snapshot, legal, budget,
//!   difficulty, seed}`, the snapshot in the Arena's jco shape -- and prints the
//!   index `jungle_game::Policy` picks. `tests/arena` asks the release
//!   component the same questions and requires the same answers.
//! * `jungle walk <games> <seed> [--repeat-bias <pct>]` plays seeded random
//!   games through `jungle_game::adjudicate` and prints one JSON object per
//!   game: the moves and, after every ply, the board, counter, side to move and
//!   result. The JavaScript referee replays them and must agree on every field.
//!   `--repeat-bias` makes each side step straight back that percentage of the
//!   time, which is how games reach the threefold repetition draw.

use std::io::{self, BufRead, Write};

use jungle_game::adjudicate::{apply, legal_moves};
use jungle_game::rng::SplitMix64;
use jungle_game::wire::{PlyMove, Snapshot, WirePiece, ANIMALS};
use jungle_game::{Level, Phase, Policy, Side};
use serde_json::{json, Value};

fn side(v: &Value) -> Result<Side, String> {
    v.as_str().and_then(Side::parse).ok_or_else(|| format!("bad side {v}"))
}

fn ply(v: &Value) -> Result<PlyMove, String> {
    let src = v["src"].as_u64().ok_or("move without src")?;
    let dst = v["dst"].as_u64().ok_or("move without dst")?;
    Ok(PlyMove::new(src as u8, dst as u8))
}

pub fn snapshot_from_json(v: &Value) -> Result<Snapshot, String> {
    let board = v["board"]
        .as_array()
        .ok_or("snapshot without board")?
        .iter()
        .map(|cell| {
            if cell.is_null() {
                return Ok(None);
            }
            let kind = cell["kind"].as_str().ok_or("piece without kind")?;
            let rank = ANIMALS.iter().position(|a| *a == kind).ok_or("bad animal")? as u8 + 1;
            Ok(Some(WirePiece { owner: side(&cell["owner"])?, rank }))
        })
        .collect::<Result<Vec<_>, String>>()?;
    let status = match v["status"].as_str() {
        Some("playing") => Phase::Playing,
        Some("won") => Phase::Won,
        Some("drawn") => Phase::Drawn,
        Some("forfeited") => Phase::Forfeited,
        other => return Err(format!("bad status {other:?}")),
    };
    Ok(Snapshot {
        rev: v["rev"].as_u64().unwrap_or(0) as u32,
        board,
        first_side: side(&v["firstSide"])?,
        to_play: side(&v["toPlay"])?,
        history: v["history"]
            .as_array()
            .map(|h| h.iter().map(ply).collect::<Result<Vec<_>, _>>())
            .transpose()?
            .unwrap_or_default(),
        no_capture_plies: v["noCapturePlies"].as_u64().unwrap_or(0) as u32,
        status,
        winner: if v["winner"].is_null() { None } else { Some(side(&v["winner"])?) },
        reason: v["reason"].as_str().unwrap_or("").to_string(),
    })
}

pub fn choose() -> Result<(), String> {
    let mut policy = Policy::new();
    let stdout = io::stdout();
    let mut out = stdout.lock();
    for line in io::stdin().lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        if line.trim().is_empty() {
            continue;
        }
        let q: Value = serde_json::from_str(&line).map_err(|e| e.to_string())?;
        let snap = snapshot_from_json(&q["snapshot"])?;
        let legal = q["legal"]
            .as_array()
            .ok_or("query without legal")?
            .iter()
            .map(ply)
            .collect::<Result<Vec<_>, _>>()?;
        let level = match q["difficulty"].as_str() {
            Some("easy") => Level::Easy,
            Some("hard") => Level::Hard,
            _ => Level::Medium,
        };
        let budget = q["budget"].as_u64().unwrap_or(20_000) as u32;
        let seed = q["seed"].as_u64().unwrap_or(0) as u32;
        let d = policy.decide(&snap, &legal, budget, level, seed);
        writeln!(out, "{}", json!({"index": d.index, "searched": d.searched, "depth": d.depth, "nodes": d.nodes}))
            .map_err(|e| e.to_string())?;
        out.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn board_string(s: &Snapshot) -> String {
    s.board
        .iter()
        .map(|c| match c {
            None => '.',
            Some(p) if p.owner == Side::Red => (b'0' + p.rank) as char,
            Some(p) => (b'a' + p.rank - 1) as char,
        })
        .collect()
}

pub fn walk(args: &[String]) -> Result<(), String> {
    // The flag first, wherever it is, so the positionals are what is left.
    let mut positional: Vec<&String> = Vec::new();
    let mut repeat_bias: u64 = 0;
    let mut rest = args.iter();
    while let Some(a) = rest.next() {
        if a == "--repeat-bias" {
            repeat_bias = rest
                .next()
                .and_then(|s| s.parse().ok())
                .filter(|&p| p <= 100)
                .ok_or("--repeat-bias takes a percentage, 0 to 100")?;
        } else if a.starts_with("--") {
            return Err(format!("unknown flag {a}"));
        } else {
            positional.push(a);
        }
    }
    let number = |i: usize, default: u64, what: &str| -> Result<u64, String> {
        positional
            .get(i)
            .map_or(Ok(default), |s| s.parse().map_err(|_| format!("bad {what} {s:?}")))
    };
    let games = number(0, 20, "game count")? as usize;
    let seed = number(1, 1, "seed")?;
    let mut rng = SplitMix64::new(seed);
    let stdout = io::stdout();
    let mut out = stdout.lock();
    for g in 0..games {
        let first = if g % 2 == 0 { Side::Red } else { Side::Blue };
        let mut s = Snapshot::opening(first);
        let mut plies = Vec::new();
        while s.status == Phase::Playing && s.rev < 3_000 {
            let pos = s.position().map_err(|e| e.to_string())?;
            let legal = legal_moves(&pos);
            // Prefer captures and den entries most of the time, so games reach
            // every kind of ending rather than drifting into the 100-ply draw.
            let noisy: Vec<PlyMove> = legal
                .iter()
                .copied()
                .filter(|m| pos.piece_at(m.dst).is_some() || m.dst == 3 || m.dst == 59)
                .collect();
            let pool = if !noisy.is_empty() && rng.below(4) != 0 { &noisy } else { &legal };
            // The mover's own previous move, reversed, when it is still legal.
            let back = (repeat_bias > 0 && s.history.len() >= 2)
                .then(|| {
                    let m = s.history[s.history.len() - 2];
                    PlyMove::new(m.dst, m.src)
                })
                .filter(|m| legal.contains(m));
            let m = match back {
                Some(b) if rng.below(100) < repeat_bias => b,
                _ => pool[rng.below(pool.len() as u64) as usize],
            };
            s = apply(&s, m).map_err(|e| e.to_string())?;
            plies.push(json!({
                "move": [m.src, m.dst],
                "board": board_string(&s),
                "noCapturePlies": s.no_capture_plies,
                "toPlay": s.to_play.name(),
                "status": s.status.name(),
                "winner": s.winner.map(Side::name),
                "reason": s.reason,
                "legal": legal.len(),
            }));
        }
        writeln!(out, "{}", json!({"firstSide": first.name(), "plies": plies})).map_err(|e| e.to_string())?;
    }
    Ok(())
}
