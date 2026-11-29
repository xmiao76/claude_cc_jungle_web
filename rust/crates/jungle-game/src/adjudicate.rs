//! The referee's rules in Rust: what is legal, and what a move commits.
//!
//! This is the Rust twin of the JavaScript referee in
//! `public/conformance/referee.mjs`. The Arena's own referee owns every real
//! match; these exist so the standalone site, the tests and the renderer agree
//! with it on the details the brief fixes: legal lists sorted by `(src, dst)`,
//! the counter, `to-play` flipping even into a terminal snapshot, the terminal
//! order of `desktop-jungle-v2` (den, elimination, immobilization, repetition,
//! no-capture) and the reason strings.

use jungle_core::bitboard::own_den;
use jungle_core::position::Position;
use jungle_core::types::Color;

use crate::side::Side;
use crate::wire::{board_of, Phase, PlyMove, Snapshot, WireError};

pub const REASON_DEN: &str = "den";
pub const REASON_ELIMINATION: &str = "elimination";
pub const REASON_IMMOBILIZATION: &str = "immobilization";
pub const REASON_REPETITION: &str = "repetition";
pub const REASON_NO_CAPTURE: &str = "no-capture";
pub const REASON_TIMEOUT: &str = "timeout";
pub const REASON_TRAP: &str = "trap";
pub const REASON_INVALID_MOVE: &str = "invalid-move";

/// Every legal move for the side to move, sorted by `(src, dst)`: the exact list
/// and order the Arena's referee hands to `choose-move`.
pub fn legal_moves(pos: &Position) -> Vec<PlyMove> {
    let mut out: Vec<PlyMove> = jungle_core::generate(pos)
        .as_slice()
        .iter()
        .map(|&m| PlyMove::from_engine(m))
        .collect();
    out.sort_unstable();
    out
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Outcome {
    pub status: Phase,
    pub winner: Option<Side>,
    /// One of the `REASON_*` strings, or `""` while playing.
    pub reason: &'static str,
}

impl Outcome {
    pub const PLAYING: Outcome = Outcome {
        status: Phase::Playing,
        winner: None,
        reason: "",
    };
}

/// The result of the position just reached, in `desktop-jungle-v2` order: enemy
/// den reached, opponent has no pieces, opponent has no legal move, the
/// position occurring for the third time, then the hundredth ply without a
/// capture. The first three are wins for the side that just moved; the last two
/// are draws.
///
/// The repetition count comes from the keys `pos` carries, so `pos` must be the
/// game's position -- [`Snapshot::position`] or one built by `make` from it --
/// not a bare board.
pub fn outcome(pos: &Position) -> Outcome {
    if let Some(winner) = pos.result() {
        let loser: Color = winner.flip();
        // Den first: a piece on the loser's den is a den win even if the loser
        // also has no pieces left (only constructible, since a den entry never
        // captures, but the brief fixes the order).
        let on_den = pos
            .piece_at(own_den(loser.index()))
            .is_some_and(|p| p.color() == winner);
        let reason = if on_den {
            REASON_DEN
        } else {
            REASON_ELIMINATION
        };
        return Outcome {
            status: Phase::Won,
            winner: Some(Side::from_color(winner)),
            reason,
        };
    }
    if !pos.has_legal_moves() {
        return Outcome {
            status: Phase::Won,
            winner: Some(Side::from_color(pos.side_to_move().flip())),
            reason: REASON_IMMOBILIZATION,
        };
    }
    if pos.repetitions() >= 3 {
        return Outcome {
            status: Phase::Drawn,
            winner: None,
            reason: REASON_REPETITION,
        };
    }
    if pos.is_fifty_move_draw() {
        return Outcome {
            status: Phase::Drawn,
            winner: None,
            reason: REASON_NO_CAPTURE,
        };
    }
    Outcome::PLAYING
}

/// Commit one legal move: the board, history, revision and counter advance
/// once, `to-play` passes to the opponent (terminal snapshots included), and
/// the result is adjudicated.
///
/// The repetition count comes from `snap`'s history (see
/// [`Snapshot::position`]); a history that does not fit the board is ignored,
/// and then so are the repetitions it would have shown. Snapshots this
/// function produced always fit. The Arena's own referee owns real matches.
pub fn apply(snap: &Snapshot, mv: PlyMove) -> Result<Snapshot, WireError> {
    if snap.status.is_terminal() {
        return Err(WireError::GameOver);
    }
    let mut pos = snap.position()?;
    if !mv.in_bounds() || !legal_moves(&pos).contains(&mv) {
        return Err(WireError::IllegalMove(mv));
    }
    pos.make(mv.to_engine());
    let result = outcome(&pos);
    let mut history = snap.history.clone();
    history.push(mv);
    Ok(Snapshot {
        rev: snap.rev + 1,
        board: board_of(&pos),
        first_side: snap.first_side,
        to_play: Side::from_color(pos.side_to_move()),
        history,
        no_capture_plies: pos.halfmove_clock() as u32,
        status: result.status,
        winner: result.winner,
        reason: result.reason.to_string(),
    })
}

/// A forfeit by `loser`: the board, turn, counter and history stay; the
/// revision advances once; the other seat wins.
pub fn forfeit(snap: &Snapshot, loser: Side, reason: &str) -> Snapshot {
    Snapshot {
        rev: snap.rev + 1,
        status: Phase::Forfeited,
        winner: Some(loser.opponent()),
        reason: reason.to_string(),
        ..snap.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opening_lists_match_the_handshake() {
        let red = legal_moves(&Snapshot::opening(Side::Red).position().unwrap());
        assert_eq!(red.len(), 24);
        assert_eq!(red[0], PlyMove::new(42, 35));
        assert_eq!(red[23], PlyMove::new(62, 61));
        let blue = legal_moves(&Snapshot::opening(Side::Blue).position().unwrap());
        assert_eq!(blue.len(), 24);
        assert_eq!(blue[0], PlyMove::new(0, 1));
    }

    #[test]
    fn a_commit_advances_everything_once() {
        let s0 = Snapshot::opening(Side::Red);
        let s1 = apply(&s0, PlyMove::new(42, 35)).unwrap();
        assert_eq!(s1.rev, 1);
        assert_eq!(s1.history, vec![PlyMove::new(42, 35)]);
        assert_eq!(s1.no_capture_plies, 1);
        assert_eq!(s1.to_play, Side::Blue);
        assert_eq!(s1.board[42], None);
        assert_eq!(
            s1.board[35].map(|p| (p.owner, p.rank)),
            Some((Side::Red, 8))
        );
        assert_eq!(s1.status, Phase::Playing);
        assert!(apply(&s1, PlyMove::new(35, 28)).is_err(), "not Red's turn");
    }

    #[test]
    fn den_outranks_elimination() {
        // A red cat alone enters an empty-handed Blue's den.
        let mut s = Snapshot::opening(Side::Red);
        s.board = vec![None; 63];
        s.board[2] = Some(crate::wire::WirePiece {
            owner: Side::Red,
            rank: 2,
        });
        s.board[0] = Some(crate::wire::WirePiece {
            owner: Side::Blue,
            rank: 1,
        });
        let mut pos = s.position().unwrap();
        pos.make(PlyMove::new(2, 3).to_engine());
        assert_eq!(outcome(&pos).reason, REASON_DEN);
        // And with Blue's last piece gone as well, still a den win.
        let mut bare = Snapshot::opening(Side::Red);
        bare.board = vec![None; 63];
        bare.board[3] = Some(crate::wire::WirePiece {
            owner: Side::Red,
            rank: 2,
        });
        bare.to_play = Side::Blue;
        assert_eq!(outcome(&bare.board_position().unwrap()).reason, REASON_DEN);
    }

    #[test]
    fn index_zero_against_itself_draws_by_repetition() {
        // Both sides always taking legal index 0 from the opening shuttle a
        // piece back and forth; the third occurrence comes at revision 11 with
        // Red first and 12 with Blue first (the JS referee's match tests pin
        // the same numbers).
        for (first, rev) in [(Side::Red, 11), (Side::Blue, 12)] {
            let mut s = Snapshot::opening(first);
            while s.status == Phase::Playing {
                let legal = legal_moves(&s.position().unwrap());
                s = apply(&s, legal[0]).unwrap();
            }
            assert_eq!(
                (s.rev, s.reason.as_str()),
                (rev, REASON_REPETITION),
                "{first:?}"
            );
            assert_eq!(s.status, Phase::Drawn);
            assert_eq!(s.winner, None);
            assert!(apply(&s, PlyMove::new(0, 1)).is_err(), "drawn is terminal");
        }
    }

    #[test]
    fn a_forfeit_keeps_the_board_and_bumps_rev() {
        let s1 = apply(&Snapshot::opening(Side::Red), PlyMove::new(42, 35)).unwrap();
        let f = forfeit(&s1, Side::Blue, REASON_TIMEOUT);
        assert_eq!(f.rev, 2);
        assert_eq!(f.history, s1.history);
        assert_eq!(f.board, s1.board);
        assert_eq!(f.to_play, s1.to_play);
        assert_eq!(f.status, Phase::Forfeited);
        assert_eq!(f.winner, Some(Side::Red));
        assert_eq!(f.last_move(), None);
        assert!(apply(&f, PlyMove::new(0, 1)).is_err());
    }
}
