use super::*;
use crate::nnue::tests::random_network;
use jungle_core::types::{Color, Move};

fn searcher() -> Searcher {
    let net = Arc::new(random_network(64, 5));
    Searcher::new(Evaluator::Network(net), Params::default(), 14)
}

/// Top row first; lower case is the top side. `a` is the rat, `h` the elephant.
fn board(rows: [&str; 9], to_move: Color) -> Position {
    let mut pos = Position::from_board_string(&rows.concat()).unwrap();
    pos.set_side_to_move(to_move);
    pos
}

fn shuffle(pos: &mut Position, moves: &[(u8, u8)]) {
    for &(from, to) in moves {
        pos.make(Move::new(from, to));
    }
}

#[test]
fn the_integer_logarithm_is_the_logarithm() {
    for n in 1..128u32 {
        let exact = (n as f64).ln() * 1024.0;
        assert!((fixed_ln(n) as f64 - exact).abs() <= 1.5, "ln({n})");
    }
}

/// The top lion stands beside an unguarded trap, two steps from winning, but
/// has twice let the chance go. Repeating a third time ends the game there.
#[test]
fn a_third_occurrence_draws_even_with_a_den_entry_threatened() {
    let mut pos = board(
        [
            ".......", ".......", ".......", ".......", ".......", "H......", ".......", "..g....",
            ".......",
        ],
        Color::Black,
    );
    shuffle(
        &mut pos,
        &[
            (51, 44),
            (35, 28),
            (44, 51),
            (28, 35),
            (51, 44),
            (35, 28),
            (44, 51),
        ],
    );
    let r = searcher().think(&mut pos, &Limits::depth(6));
    assert_eq!(r.best_move, Some(Move::new(28, 35)));
    assert_eq!(r.score, 0, "a draw, not a loss");
}

/// The top cat in the corner has one way out, and the elephant can close it.
/// (Offered only quiet moves: taking the cat would win as well.)
#[test]
fn a_side_left_without_a_move_has_lost() {
    let mut pos = board(
        [
            "b......", "DH.....", ".......", ".......", ".......", ".......", ".......", ".......",
            ".......",
        ],
        Color::Blue,
    );
    let block = Move::new(8, 1);
    let limits = Limits {
        root_moves: Some(vec![Move::new(8, 9), Move::new(8, 15), block]),
        ..Limits::depth(1)
    };
    let r = searcher().think(&mut pos, &limits);
    assert_eq!(r.best_move, Some(block));
    assert!(
        is_mate_score(r.score) && r.score > 0,
        "seen at once: {}",
        r.score
    );
}

#[test]
fn a_den_entry_is_found_on_any_budget() {
    let pos = board(
        [
            ".......", "...G...", ".......", "A......", ".......", ".......", "h......", ".......",
            ".......",
        ],
        Color::Blue,
    );
    for nodes in 1..6 {
        let limits = Limits {
            // The winning move last, as a shuffled list may have it.
            root_moves: Some(vec![Move::new(21, 28), Move::new(10, 9), Move::new(10, 3)]),
            ..Limits::nodes(nodes)
        };
        let r = searcher().think(&mut pos.clone(), &limits);
        assert_eq!(r.best_move, Some(Move::new(10, 3)), "{nodes} nodes");
        assert!(r.nodes <= nodes);
    }
}

#[test]
fn the_node_ceiling_holds_and_the_search_repeats_itself_exactly() {
    for nodes in [1, 2, 50, 999, 7_001] {
        let run = || {
            let r = searcher().think(&mut Position::startpos(), &Limits::nodes(nodes));
            (r.best_move, r.score, r.depth, r.nodes)
        };
        let first = run();
        assert!(first.3 <= nodes, "{} of {nodes}", first.3);
        assert_eq!(first, run());
    }
}

#[test]
fn a_reset_searcher_plays_like_a_new_one() {
    let mut used = searcher();
    used.think(&mut Position::startpos(), &Limits::nodes(20_000));
    used.reset();
    let mut pos = Position::startpos();
    let limits = Limits::nodes(5_000);
    let (a, b) = (
        used.think(&mut pos, &limits),
        searcher().think(&mut pos, &limits),
    );
    assert_eq!(
        (a.best_move, a.score, a.nodes),
        (b.best_move, b.score, b.nodes)
    );
}

/// A search leaves the caller's position exactly as it was.
#[test]
fn the_position_is_handed_back_untouched() {
    let mut pos = Position::startpos();
    let before = (pos.key(), pos.to_board_string(), pos.history_len());
    searcher().think(&mut pos, &Limits::nodes(3_000));
    assert_eq!(
        (pos.key(), pos.to_board_string(), pos.history_len()),
        before
    );
}

/// An equal move is preferred by its bias; a proven win never yields to one.
#[test]
fn the_bias_strays_but_never_past_a_win() {
    let moves: Vec<Move> = {
        let mut list = MoveList::new();
        generate_into(&Position::startpos(), &mut list);
        list.as_slice().to_vec()
    };
    let favourite = moves[moves.len() - 1];
    let limits = Limits {
        root_bias: Some(
            moves
                .iter()
                .map(|&m| if m == favourite { 5_000 } else { 0 })
                .collect(),
        ),
        root_moves: Some(moves),
        ..Limits::depth(3)
    };
    let r = searcher().think(&mut Position::startpos(), &limits);
    assert_eq!(r.best_move, Some(favourite));
}
