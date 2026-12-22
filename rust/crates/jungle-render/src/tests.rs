use super::*;
use crate::text::{glyph, text_width};
use jungle_game::adjudicate::{apply, forfeit, legal_moves};
use jungle_game::wire::PlyMove;

/// Identify the piece drawn in a display cell by matching it against every
/// token, on the opaque pixels of the token's disc. The marks under a piece
/// show only around its edge, so they cannot disturb the match.
pub(crate) fn classify(frame: &[u8], cell: usize) -> Option<WirePiece> {
    static ART: std::sync::OnceLock<Art> = std::sync::OnceLock::new();
    let art = ART.get_or_init(Art::unpack);
    let (x, y) = cell_origin(cell);
    let mut best: Option<(f64, WirePiece)> = None;
    for owner in [Side::Red, Side::Blue] {
        for rank in 1..=8u8 {
            let piece = WirePiece { owner, rank };
            let token = art.token(owner, rank).unwrap().pixels;
            let (mut diff, mut n) = (0f64, 0usize);
            for row in 5..48 {
                for col in 5..CELL - 5 {
                    let i = (row * CELL + col) * 4;
                    if token[i + 3] < 255 {
                        continue;
                    }
                    let f = ((y as usize + row) * WIDTH + x as usize + col) * 4;
                    for k in 0..3 {
                        diff += (frame[f + k] as f64 - token[i + k] as f64).abs();
                    }
                    n += 3;
                }
            }
            let score = diff / n.max(1) as f64;
            if best.is_none_or(|(s, _)| score < s) {
                best = Some((score, piece));
            }
        }
    }
    best.filter(|(s, _)| *s < 2.0).map(|(_, p)| p)
}

/// The paper inside the sign's stitched border.
const SIGN_WIDTH: i32 = 360;

fn play(first: Side, n: usize) -> Snapshot {
    let mut s = Snapshot::opening(first);
    for k in 0..n {
        let legal = legal_moves(&s.position().unwrap());
        s = apply(&s, legal[(k * 7 + 3) % legal.len()]).unwrap();
        if s.status.is_terminal() {
            break;
        }
    }
    s
}

fn assert_contract(frame: &[u8]) {
    assert_eq!(frame.len(), FRAME_BYTES);
    assert_eq!(FRAME_BYTES, 1_032_192);
    assert!(
        frame.chunks(4).all(|p| p[3] == 255),
        "every pixel must be opaque"
    );
}

fn fnv1a(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, &b| {
        (h ^ b as u64).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

#[test]
fn frames_meet_the_contract() {
    let mut r = Renderer::new();
    for snap in [Snapshot::opening(Side::Red), play(Side::Blue, 9)] {
        for flipped in [false, true] {
            for progress in [0u16, 200, 333, 667, 1000, 4000] {
                assert_contract(r.render(&snap, flipped, progress));
            }
        }
    }
}

#[test]
fn flip_changes_only_the_view_and_rendering_is_deterministic() {
    let snap = play(Side::Red, 6);
    let a = Renderer::new().render(&snap, false, 1000).to_vec();
    let b = Renderer::new().render(&snap, false, 1000).to_vec();
    let mut shared = Renderer::new();
    shared.render(&snap, true, 333);
    let c = shared.render(&snap, false, 1000).to_vec();
    let flipped = Renderer::new().render(&snap, true, 1000).to_vec();
    assert_eq!(a, b, "same snapshot, same bytes");
    assert_eq!(a, c, "earlier frames must not leak into a settled frame");
    assert_ne!(a, flipped, "the flipped frame must differ");
}

#[test]
fn every_piece_is_where_the_snapshot_says_in_both_orientations() {
    let mut r = Renderer::new();
    for snap in [
        Snapshot::opening(Side::Red),
        play(Side::Red, 14),
        play(Side::Blue, 21),
    ] {
        assert_eq!(snap.status, Phase::Playing);
        for flipped in [false, true] {
            let frame = r.render(&snap, flipped, 1000).to_vec();
            for sq in 0..BOARD_CELLS {
                assert_eq!(
                    classify(&frame, display_cell(sq, flipped)),
                    snap.board[sq],
                    "square {sq}, flipped {flipped}"
                );
            }
        }
    }
}

#[test]
fn a_move_animates_and_settles() {
    // A capture: red rat takes the blue elephant.
    let mut s = Snapshot::opening(Side::Red);
    s.board = vec![None; BOARD_CELLS];
    s.board[42] = Some(WirePiece {
        owner: Side::Red,
        rank: 1,
    });
    s.board[43] = Some(WirePiece {
        owner: Side::Blue,
        rank: 8,
    });
    s.board[6] = Some(WirePiece {
        owner: Side::Blue,
        rank: 3,
    });
    // A sparse start cannot be replayed from the opening, so this one settles
    // immediately; that fallback is itself part of the contract.
    let captured = apply(&s, PlyMove::new(42, 43)).unwrap();
    let mut r = Renderer::new();
    let settled = r.render(&captured, false, 1000).to_vec();
    assert_eq!(r.render(&captured, false, 500).to_vec(), settled);

    // A real game replays, so it animates.
    let game = play(Side::Red, 5);
    let settled = r.render(&game, false, 1000).to_vec();
    let mid = r.render(&game, false, 500).to_vec();
    let start = r.render(&game, false, 0).to_vec();
    assert_ne!(mid, settled);
    assert_ne!(start, mid);
    // The mover is absent from its destination mid-flight.
    let dst = game.last_move().unwrap().dst as usize;
    assert_eq!(classify(&settled, dst), game.board[dst]);
}

#[test]
fn a_jump_and_a_capture_draw_correctly() {
    // Lion jumps 15 -> 43 across three water squares (lion-long).
    let mut s = Snapshot::opening(Side::Red);
    s.board = vec![None; BOARD_CELLS];
    s.board[15] = Some(WirePiece {
        owner: Side::Red,
        rank: 7,
    });
    s.board[0] = Some(WirePiece {
        owner: Side::Blue,
        rank: 1,
    });
    let jumped = apply(&s, PlyMove::new(15, 43)).unwrap();
    let frame = Renderer::new().render(&jumped, false, 1000).to_vec();
    assert_eq!(
        classify(&frame, 43),
        Some(WirePiece {
            owner: Side::Red,
            rank: 7
        })
    );
    assert_eq!(classify(&frame, 15), None);
    let flipped = Renderer::new().render(&jumped, true, 1000).to_vec();
    assert_eq!(
        classify(&flipped, 62 - 43),
        Some(WirePiece {
            owner: Side::Red,
            rank: 7
        })
    );
}

#[test]
fn terminal_and_forfeit_snapshots_show_a_result() {
    let mut s = Snapshot::opening(Side::Red);
    s.board = vec![None; BOARD_CELLS];
    s.board[2] = Some(WirePiece {
        owner: Side::Red,
        rank: 2,
    });
    s.board[0] = Some(WirePiece {
        owner: Side::Blue,
        rank: 1,
    });
    let won = apply(&s, PlyMove::new(2, 3)).unwrap();
    assert_eq!(won.status, Phase::Won);
    let playing = play(Side::Red, 4);
    let forfeited = forfeit(&playing, Side::Blue, REASON_TIMEOUT);
    let mut drawn = playing.clone();
    drawn.status = Phase::Drawn;
    drawn.reason = REASON_NO_CAPTURE.into();

    let mut r = Renderer::new();
    let p = r.render(&playing, false, 1000).to_vec();
    for snap in [&forfeited, &drawn] {
        let f = r.render(snap, false, 1000).to_vec();
        assert_contract(&f);
        assert_ne!(f, p, "{:?} must look different from play", snap.status);
        // The banner covers the middle rows only: the back ranks still classify.
        for sq in (0..14).chain(49..63) {
            assert_eq!(classify(&f, sq), snap.board[sq], "square {sq}");
        }
    }
    // A forfeit has no move to animate, so every progress shows the result.
    assert_eq!(
        r.render(&forfeited, false, 200).to_vec(),
        r.render(&forfeited, false, 1000).to_vec()
    );
    assert_contract(r.render(&won, true, 1000));
}

#[test]
fn a_repetition_draw_shows_its_banner() {
    // Both sides taking index 0 draw by repetition at revision 11.
    let mut s = Snapshot::opening(Side::Red);
    while s.status == Phase::Playing {
        let legal = legal_moves(&s.position().unwrap());
        s = apply(&s, legal[0]).unwrap();
    }
    assert_eq!(s.reason, REASON_REPETITION);
    let mut r = Renderer::new();
    let f = r.render(&s, false, 1000).to_vec();
    assert_contract(&f);
    let mut playing = s.clone();
    playing.status = Phase::Playing;
    playing.reason.clear();
    assert_ne!(f, r.render(&playing, false, 1000).to_vec());
    assert_contract(r.render(&s, true, 1000));
}

#[test]
fn the_footer_carries_the_title_and_fits_the_banner() {
    let line = footer(4_294_967_295);
    let expected = format!(
        "{} {} · rev 4294967295",
        jungle_game::metadata::title(),
        jungle_game::metadata::GAME_VERSION
    );
    assert_eq!(line.as_str(), expected);
    let width = text_width(&FONT_LABEL, line.as_str());
    assert!(width <= SIGN_WIDTH, "{width} px is wider than the banner");
    // Every character of the footer has a glyph: nothing silently vanishes.
    for ch in line.as_str().chars() {
        assert!(glyph(&FONT_LABEL, ch).is_some(), "no glyph for {ch:?}");
    }
}

#[test]
fn reason_lines_are_sanitized_whole_characters() {
    assert_eq!(sanitized("a\u{7}b\u{202e}·c").as_str(), "ab·c");
    // 63 ASCII bytes then a two-byte dot: the dot does not fit and is dropped
    // whole instead of corrupting the line.
    let long = format!("{}·", "x".repeat(63));
    assert_eq!(sanitized(&long).as_str(), "x".repeat(63));
    let reason = sanitized("forfeit: the opponent chose an invalid move");
    assert!(text_width(&FONT_REASON, reason.as_str()) <= SIGN_WIDTH);
}

#[test]
fn malformed_snapshots_render_instead_of_trapping() {
    let mut r = Renderer::new();
    let mut s = Snapshot::opening(Side::Red);
    s.board.truncate(10);
    assert_contract(r.render(&s, false, 1000));
    let mut s = Snapshot::opening(Side::Red);
    s.board[30] = Some(WirePiece {
        owner: Side::Blue,
        rank: 9,
    });
    s.history = vec![PlyMove::new(200, 255), PlyMove::new(0, 0)];
    s.rev = 2;
    s.reason = "\u{0}\u{200b}weird\nreason".into();
    s.status = Phase::Forfeited;
    for p in [0, 500, 1000] {
        assert_contract(r.render(&s, true, p));
    }
    // A last move off the board, mid-animation: must draw, not index out.
    let mut s = Snapshot::opening(Side::Red);
    for bad in [
        PlyMove::new(200, 3),
        PlyMove::new(42, 63),
        PlyMove::new(255, 255),
    ] {
        s.history = vec![bad];
        s.rev = 1;
        for p in [0, 333, 999, 1000] {
            assert_contract(r.render(&s, false, p));
        }
    }
}

#[test]
fn golden_frames() {
    // Pin the exact pixels of a few frames, so an accidental change to the art
    // pipeline or the drawing order is caught. If a change is deliberate,
    // update the hashes (and look at the frames first).
    let mut r = Renderer::new();
    let opening = fnv1a(r.render(&Snapshot::opening(Side::Red), false, 1000));
    let flipped = fnv1a(r.render(&Snapshot::opening(Side::Red), true, 1000));
    let game = play(Side::Red, 5);
    let mid = fnv1a(r.render(&game, false, 500));
    let golden = [opening, flipped, mid];
    let expected: [u64; 3] = GOLDEN;
    assert_eq!(golden, expected, "golden frames moved: {golden:#018x?}");
}

// Opening, opening flipped, and a mid-animation frame of a five-ply game. Looked
// at before pinning (v5.0.0, with `examples/frames.rs`).
const GOLDEN: [u64; 3] = [
    0x0e19_8eb1_741f_813a,
    0xa0d3_e0cd_890d_3dbe,
    0xb26c_f2bb_c6ce_52a3,
];

#[test]
fn the_result_words_fit_the_sign_in_the_display_face() {
    for title in ["RED WINS", "BLUE WINS", "DRAW", "GAME OVER", "INVALID"] {
        for ch in title.chars() {
            assert!(glyph(&FONT_TITLE, ch).is_some(), "no glyph for {ch:?}");
        }
        let width = text_width(&FONT_TITLE, title);
        assert!(width <= SIGN_WIDTH, "{title}: {width} px");
    }
}

#[test]
fn every_token_carries_its_animal_s_name() {
    // The caption changes pixels only on the plaque, on all sixteen tokens.
    let (blank, named) = (Art::unpack(), captioned(Art::unpack()));
    for owner in [Side::Red, Side::Blue] {
        for rank in 1..=8u8 {
            let blank = blank.token(owner, rank).unwrap().pixels;
            let named = named.token(owner, rank).unwrap().pixels;
            let changed: Vec<usize> = (0..CELL * CELL)
                .filter(|&p| named[p * 4..p * 4 + 4] != blank[p * 4..p * 4 + 4])
                .map(|p| p / CELL)
                .collect();
            assert!(changed.len() > 40, "{owner:?} rank {rank} has no caption");
            assert!(changed.iter().all(|&row| (49..63).contains(&row)));
        }
    }
}

#[test]
fn every_progress_before_the_end_still_moves() {
    let game = play(Side::Red, 5);
    let mut r = Renderer::new();
    let settled = r.render(&game, false, 1000).to_vec();
    assert_eq!(r.render(&game, false, 4000).to_vec(), settled);
    for progress in (0..1000).step_by(50) {
        assert_ne!(r.render(&game, false, progress).to_vec(), settled);
    }
}
