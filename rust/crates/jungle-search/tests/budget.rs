//! `Limits::exact_nodes` and `Limits::root_moves`: the two search controls the
//! Arena component depends on.
//!
//! The Arena's contract makes the node budget a *ceiling* that counts every
//! visited position (root, leaves and repeat visits), and accepts only an index
//! into the referee's legal list. These tests pin both, and the determinism the
//! component's "same inputs, same index" promise rests on.

use jungle_core::position::Position;
use jungle_core::types::{Color, Move};
use jungle_core::generate;
use jungle_search::{Limits, Searcher};

/// A spread of real positions: the opening for both first movers, and the
/// positions a few plies into a deterministic self-play walk.
fn positions() -> Vec<Position> {
    let mut out = vec![Position::startpos(), Position::startpos_with(Color::Black)];
    let mut pos = Position::startpos();
    let mut s = Searcher::new(1);
    for _ in 0..24 {
        let r = s.think(&mut pos.clone(), &Limits::nodes(3_000));
        let Some(m) = r.best_move else { break };
        pos.make(m);
        if pos.is_terminal() {
            break;
        }
        out.push(pos.clone());
    }
    out
}

#[test]
fn exact_budget_is_a_hard_ceiling() {
    for (i, p) in positions().iter().enumerate() {
        for budget in [1u64, 2, 10, 100, 999, 1_000, 2_049, 5_000, 20_000] {
            let mut s = Searcher::new(4);
            let r = s.think(&mut p.clone(), &Limits::exact_nodes(budget));
            assert!(
                r.nodes <= budget,
                "position {i}: budget {budget} but {} nodes visited",
                r.nodes.max(budget + 1)
            );
            assert!(r.best_move.is_some(), "position {i}: no move at budget {budget}");
        }
    }
}

#[test]
fn an_exact_zero_budget_counts_nothing_even_with_one_move() {
    let p = Position::startpos();
    let only = generate(&p).as_slice()[0];
    let limits = Limits {
        root_moves: Some(vec![only]),
        ..Limits::exact_nodes(0)
    };
    let r = Searcher::new(1).think(&mut p.clone(), &limits);
    assert_eq!(r.best_move, Some(only));
    assert_eq!(r.nodes, 0);
}

#[test]
fn polled_budget_may_overrun_but_exact_does_not() {
    // The default (polled) node limit is checked every 2048 nodes; the exact one
    // on every node. Pin the difference so nobody "simplifies" one into the
    // other: A/B matches rely on the polled one staying as it was.
    let p = Position::startpos();
    let polled = Searcher::new(4).think(&mut p.clone(), &Limits::nodes(1_000));
    let exact = Searcher::new(4).think(&mut p.clone(), &Limits::exact_nodes(1_000));
    assert!(exact.nodes <= 1_000);
    assert!(polled.nodes > 1_000, "polled limit no longer overruns: {}", polled.nodes);
}

#[test]
fn same_inputs_same_move_after_reset() {
    for p in positions() {
        let limits = Limits::exact_nodes(20_000);
        let mut a = Searcher::new(4);
        let first = a.think(&mut p.clone(), &limits);
        // Searching an unrelated position must not leak into the next answer
        // once the searcher is reset, which is what the component does per call.
        a.think(&mut Position::startpos_with(Color::Black), &limits);
        a.reset();
        let again = a.think(&mut p.clone(), &limits);
        let fresh = Searcher::new(4).think(&mut p.clone(), &limits);
        assert_eq!(first.best_move, again.best_move);
        assert_eq!(first.best_move, fresh.best_move);
        assert_eq!(first.nodes, fresh.nodes);
        assert_eq!(first.score, fresh.score);
    }
}

#[test]
fn root_moves_restricts_the_choice() {
    let p = Position::startpos();
    let all: Vec<Move> = generate(&p).as_slice().to_vec();
    for &only in &all {
        let limits = Limits {
            root_moves: Some(vec![only]),
            ..Limits::exact_nodes(2_000)
        };
        let r = Searcher::new(4).think(&mut p.clone(), &limits);
        assert_eq!(r.best_move, Some(only));
    }
    // A pair: the answer is one of the two, never anything else.
    let pair = vec![all[3], all[17]];
    let limits = Limits {
        root_moves: Some(pair.clone()),
        ..Limits::exact_nodes(20_000)
    };
    let r = Searcher::new(4).think(&mut p.clone(), &limits);
    assert!(pair.contains(&r.best_move.unwrap()));
}

#[test]
fn root_moves_the_engine_rejects_are_dropped() {
    let p = Position::startpos();
    // 0 -> 62 is not a move at all; with nothing usable left there is no move.
    let limits = Limits {
        root_moves: Some(vec![Move::new(0, 62)]),
        ..Limits::exact_nodes(2_000)
    };
    let r = Searcher::new(4).think(&mut p.clone(), &limits);
    assert_eq!(r.best_move, None);
}

#[test]
fn root_order_breaks_ties_reproducibly() {
    // Reordering the root list may change the choice among equals, but the
    // same order always gives the same answer.
    let p = Position::startpos();
    let mut moves: Vec<Move> = generate(&p).as_slice().to_vec();
    let a = Searcher::new(4).think(
        &mut p.clone(),
        &Limits { root_moves: Some(moves.clone()), ..Limits::exact_nodes(5_000) },
    );
    moves.reverse();
    let b1 = Searcher::new(4).think(
        &mut p.clone(),
        &Limits { root_moves: Some(moves.clone()), ..Limits::exact_nodes(5_000) },
    );
    let b2 = Searcher::new(4).think(
        &mut p.clone(),
        &Limits { root_moves: Some(moves.clone()), ..Limits::exact_nodes(5_000) },
    );
    assert_eq!(b1.best_move, b2.best_move);
    assert!(a.best_move.is_some());
}
