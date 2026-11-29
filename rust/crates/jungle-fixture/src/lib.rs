//! The conformance fixture: the simplest entrant that honours the contract.
//!
//! It always chooses legal index 0 and draws a deliberately plain board --
//! flat grey land, flat blue water, discs for pieces with one pip per rank --
//! so it is impossible to confuse with the real entrant on screen. The
//! conformance host plays the release binary against it in both seats.
//!
//! It shares no code with the engine: only the WIT. `engine-version` and
//! `model-platform` are empty on purpose: the two fields the Arena allows to
//! be, so the conformance host exercises both.

pub const WIDTH: usize = 448;
pub const HEIGHT: usize = 576;
const CELL: usize = 64;

const WATER: [usize; 12] = [22, 23, 25, 26, 29, 30, 32, 33, 36, 37, 39, 40];
const TRAPS: [usize; 6] = [2, 4, 10, 52, 58, 60];
const DENS: [usize; 2] = [3, 59];

/// A plain frame: `board[i]` is `None` or `(is_red, rank 1..=8)`.
pub fn draw(
    board: &[Option<(bool, u8)>],
    flipped: bool,
    last: Option<(u8, u8)>,
    red_to_play: bool,
    over: bool,
) -> Vec<u8> {
    let mut buf = vec![0u8; WIDTH * HEIGHT * 4];
    let mut fill = |x0: usize, y0: usize, w: usize, h: usize, c: [u8; 3]| {
        for y in y0..(y0 + h).min(HEIGHT) {
            for x in x0..(x0 + w).min(WIDTH) {
                let i = (y * WIDTH + x) * 4;
                buf[i..i + 4].copy_from_slice(&[c[0], c[1], c[2], 255]);
            }
        }
    };
    for sq in 0..63usize {
        let cell = if flipped { 62 - sq } else { sq };
        let (x, y) = ((cell % 7) * CELL, (cell / 7) * CELL);
        let base = if WATER.contains(&sq) {
            [70, 110, 170]
        } else if DENS.contains(&sq) {
            [170, 150, 90]
        } else if TRAPS.contains(&sq) {
            [120, 110, 100]
        } else if (sq / 7 + sq % 7) % 2 == 0 {
            [150, 150, 150]
        } else {
            [135, 135, 135]
        };
        fill(x, y, CELL, CELL, base);
        if last.is_some_and(|(s, d)| s as usize == sq || d as usize == sq) {
            fill(x + 2, y + 2, CELL - 4, 4, [240, 240, 120]);
        }
        if let Some((red, rank)) = board.get(sq).copied().flatten() {
            let colour = if red { [200, 60, 60] } else { [60, 90, 200] };
            // A disc.
            for dy in 0..CELL {
                for dx in 0..CELL {
                    let (fx, fy) = (dx as i32 - 32, dy as i32 - 32);
                    if fx * fx + fy * fy <= 24 * 24 {
                        fill(x + dx, y + dy, 1, 1, colour);
                    }
                }
            }
            // One white pip per rank, in a row.
            for p in 0..rank.min(8) as usize {
                fill(x + 12 + p * 5, y + 30, 3, 3, [255, 255, 255]);
            }
        }
    }
    // Turn or game-over strip along the top.
    let strip = if over {
        [30, 30, 30]
    } else if red_to_play {
        [200, 60, 60]
    } else {
        [60, 90, 200]
    };
    fill(0, 0, WIDTH, 4, strip);
    buf
}

#[cfg(target_arch = "wasm32")]
mod bindings {
    wit_bindgen::generate!({
        world: "competitor",
        path: "../../../wit",
    });

    use exports::jungle::arena::game::{Guest, Metadata, Phase, PlyMove, Settings, Side, Snapshot};

    struct Fixture;

    impl Guest for Fixture {
        fn info() -> Metadata {
            Metadata {
                title: "Jungle Conformance Fixture".into(),
                game_version: "1.0.0".into(),
                model: "none (fixture)".into(),
                code_agent: "ClaudeCode".into(),
                model_platform: String::new(),
                // This repository: the fixture ships with it.
                github_url: env!("CARGO_PKG_REPOSITORY").into(),
                engine_version: String::new(),
                runtime: "Rust, wasm32-unknown-unknown, WebAssembly Component Model".into(),
                rules_id: "desktop-jungle-v2".into(),
                rules_digest: "a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57"
                    .into(),
            }
        }

        fn init(_config: Settings) {}

        fn choose_move(_state: Snapshot, _legal: Vec<PlyMove>, _node_budget: u32) -> u32 {
            0
        }

        fn render(state: Snapshot, flipped: bool, _progress: u16) {
            let board: Vec<Option<(bool, u8)>> = state
                .board
                .iter()
                .map(|c| c.map(|p| (matches!(p.owner, Side::Red), p.kind as u8 + 1)))
                .collect();
            let last = if state.rev as usize == state.history.len() {
                state.history.last().map(|m| (m.src, m.dst))
            } else {
                None
            };
            let frame = super::draw(
                &board,
                flipped,
                last,
                matches!(state.to_play, Side::Red),
                !matches!(state.status, Phase::Playing),
            );
            jungle::arena::display::present(super::WIDTH as u16, super::HEIGHT as u16, &frame);
        }
    }

    export!(Fixture);
}

#[cfg(test)]
mod tests {
    #[test]
    fn frames_are_the_contract_size_and_flip() {
        let mut board = vec![None; 63];
        board[48] = Some((true, 1));
        board[0] = Some((false, 7));
        let a = super::draw(&board, false, Some((42, 35)), true, false);
        let b = super::draw(&board, true, Some((42, 35)), true, false);
        assert_eq!(a.len(), 1_032_192);
        assert!(a.chunks(4).all(|p| p[3] == 255));
        assert_ne!(a, b);
    }
}
