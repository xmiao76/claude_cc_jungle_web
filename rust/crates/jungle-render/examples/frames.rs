//! Write a set of representative frames as PNGs, to look at after a change:
//! `cargo run --release -p jungle-render --example frames -- <directory>`.

use std::fs::File;
use std::path::{Path, PathBuf};

use jungle_game::adjudicate::{
    apply, legal_moves, REASON_DEN, REASON_ELIMINATION, REASON_REPETITION, REASON_TIMEOUT,
};
use jungle_game::wire::{PlyMove, Snapshot};
use jungle_game::{terrain, Phase, Side, Terrain};
use jungle_render::{Renderer, HEIGHT, WIDTH};

fn save(dir: &Path, name: &str, frame: &[u8]) {
    let path = dir.join(format!("{name}.png"));
    let file = File::create(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut encoder = png::Encoder::new(file, WIDTH as u32, HEIGHT as u32);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut writer = encoder.write_header().expect("header");
    writer.write_image_data(frame).expect("pixels");
}

/// A game of pseudo-random moves, stopped at the first one `wanted` accepts.
/// Only a game from the opening can be replayed, and only a replayable game
/// animates.
fn game_until(wanted: impl Fn(&Snapshot, PlyMove) -> bool) -> Snapshot {
    let mut state = 0x2545_f491_4f6c_dd1du64;
    loop {
        let mut snap = Snapshot::opening(Side::Red);
        while snap.status == Phase::Playing {
            let legal = legal_moves(&snap.position().expect("a sound snapshot"));
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            let mv = legal[(state % legal.len() as u64) as usize];
            let found = wanted(&snap, mv);
            snap = apply(&snap, mv).expect("a legal move");
            if found && snap.status == Phase::Playing {
                return snap;
            }
        }
    }
}

fn finished(status: Phase, winner: Option<Side>, reason: &str) -> Snapshot {
    let mut snap = game_until(|s, _| s.history.len() == 30);
    snap.status = status;
    snap.winner = winner;
    snap.reason = reason.into();
    snap
}

fn main() {
    let dir = PathBuf::from(std::env::args().nth(1).expect("an output directory"));
    std::fs::create_dir_all(&dir).expect("the output directory");
    let mut r = Renderer::new();

    let opening = Snapshot::opening(Side::Red);
    save(&dir, "opening", r.render(&opening, false, 1000));
    save(&dir, "opening-flipped", r.render(&opening, true, 1000));

    let is_leap = |m: PlyMove| m.src.abs_diff(m.dst) != 1 && m.src.abs_diff(m.dst) != 7;
    let leap = game_until(|_, m| is_leap(m));
    let capture = game_until(|s, m| s.board[m.dst as usize].is_some());
    let swim = game_until(|_, m| terrain(m.dst as usize) == Terrain::Water);
    for (name, snap) in [("leap", &leap), ("capture", &capture), ("swim", &swim)] {
        for progress in [350, 820, 1000] {
            let name = format!("{name}-{progress}");
            save(&dir, &name, r.render(snap, false, progress));
        }
    }
    for (name, status, winner, reason) in [
        ("red-wins", Phase::Won, Some(Side::Red), REASON_DEN),
        (
            "blue-wins",
            Phase::Won,
            Some(Side::Blue),
            REASON_ELIMINATION,
        ),
        ("draw", Phase::Drawn, None, REASON_REPETITION),
        ("timeout", Phase::Forfeited, Some(Side::Red), REASON_TIMEOUT),
    ] {
        let snap = finished(status, winner, reason);
        let flipped = winner == Some(Side::Blue);
        save(&dir, name, r.render(&snap, flipped, 1000));
    }
}
