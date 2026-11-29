//! `Limits::full_movetime`: the standalone game's Hard level thinks for its
//! whole second (jungle_prompt.md, "AI thinking time") and answers sooner only
//! when more search cannot change the move.
//!
//! Wall-clock tests, so the bounds are generous: the search polls the clock
//! every 2048 nodes, a millisecond or two, and the slack above that is for a
//! busy test machine (cargo runs tests in parallel), not for the engine. The
//! tight figures come from the browsers: `docs/RELEASE.md`.

use std::time::{Duration, Instant};

use jungle_core::generate;
use jungle_core::position::Position;
use jungle_core::types::Color;
use jungle_search::{Limits, Searcher};

const MOVETIME_MS: u64 = 300;

fn full(ms: u64) -> Limits {
    Limits {
        full_movetime: true,
        ..Limits::movetime(ms)
    }
}

/// The opening, and a middlegame reached by a deterministic walk.
fn positions() -> Vec<Position> {
    let mut pos = Position::startpos();
    let mut s = Searcher::new(1);
    for _ in 0..12 {
        let m = s
            .think(&mut pos.clone(), &Limits::nodes(3_000))
            .best_move
            .unwrap();
        pos.make(m);
        assert!(!pos.is_terminal());
    }
    vec![Position::startpos(), pos]
}

#[test]
fn full_movetime_spends_the_whole_clock_and_no_more() {
    for (i, p) in positions().iter().enumerate() {
        let mut s = Searcher::new(16);
        let t0 = Instant::now();
        let r = s.think(&mut p.clone(), &full(MOVETIME_MS));
        let elapsed = t0.elapsed();
        assert!(r.best_move.is_some(), "position {i}: no move");
        assert!(
            elapsed >= Duration::from_millis(MOVETIME_MS - 10),
            "position {i}: answered after {elapsed:?} of {MOVETIME_MS} ms"
        );
        assert!(
            elapsed <= Duration::from_millis(MOVETIME_MS + 250),
            "position {i}: overran to {elapsed:?}"
        );
        assert!(generate(p).as_slice().contains(&r.best_move.unwrap()));
    }
}

#[test]
fn a_single_legal_move_is_played_at_once() {
    let p = Position::startpos();
    let only = generate(&p).as_slice()[5];
    let limits = Limits {
        root_moves: Some(vec![only]),
        ..full(1_000)
    };
    let t0 = Instant::now();
    let r = Searcher::new(1).think(&mut p.clone(), &limits);
    assert_eq!(r.best_move, Some(only));
    assert!(
        t0.elapsed() < Duration::from_millis(50),
        "{:?}",
        t0.elapsed()
    );
}

#[test]
fn a_proven_win_is_played_without_waiting() {
    // The bottom side's Elephant (H) stands right below the top den (square 3);
    // the top side keeps a Rat (a) in its far corner.
    let mut board = ['.'; 63];
    board[10] = 'H';
    board[62] = 'a';
    let mut p = Position::from_board_string(&board.iter().collect::<String>()).unwrap();
    p.set_side_to_move(Color::Blue);
    let t0 = Instant::now();
    let r = Searcher::new(4).think(&mut p.clone(), &full(1_000));
    let mv = r.best_move.expect("a move");
    assert_eq!((mv.from(), mv.to()), (10, 3), "the den is one step away");
    assert!(
        jungle_search::mate_distance(r.score).is_some(),
        "score {}",
        r.score
    );
    assert!(
        t0.elapsed() < Duration::from_millis(500),
        "{:?}",
        t0.elapsed()
    );
}

#[test]
fn the_flag_is_inert_without_a_movetime() {
    for p in positions() {
        let plain = Searcher::new(4).think(&mut p.clone(), &Limits::exact_nodes(5_000));
        let flagged = Searcher::new(4).think(
            &mut p.clone(),
            &Limits {
                full_movetime: true,
                ..Limits::exact_nodes(5_000)
            },
        );
        assert_eq!(plain.best_move, flagged.best_move);
        assert_eq!(plain.nodes, flagged.nodes);
        assert_eq!(plain.score, flagged.score);
        assert_eq!(plain.depth, flagged.depth);
    }
}
