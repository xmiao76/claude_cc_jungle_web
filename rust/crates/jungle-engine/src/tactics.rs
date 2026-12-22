//! Exact den tactics, read off the bitboards without visiting a node.
//!
//! Entering the enemy den wins at once, and the only way in is through one of
//! the three trap squares beside it. That makes the last few plies of a den
//! race *decidable by inspection*, which matters twice: the answers are exact
//! where a static evaluation is worst, and they cost nothing where every
//! visited position is charged against the Arena's node budget.
//!
//! Three facts are used, all following from the rules:
//!
//! 1. A piece of the side to move on an enemy trap enters the den now.
//! 2. An enemy on one of *our* traps enters our den next move. We cannot block
//!    (nobody may stand in their own den), so the only defence is to capture
//!    it. It stands there at rank 0, so any adjacent piece can. Two such
//!    enemies, or one that nothing can reach, and the game is lost.
//! 3. If nothing threatens us, stepping onto an enemy trap that no enemy piece
//!    is next to wins: they get one move, it cannot remove the piece, and we
//!    walk in.
//!
//! Trap squares never touch water, and no river jump lands on one, so
//! "adjacent" is the whole attack rule here.

use jungle_core::bitboard::{home_traps, iter_squares, weakening_traps, Bitboard, ADJACENT};
use jungle_core::position::{Position, FIFTY_MOVE_PLIES};
use jungle_core::rules::can_capture;
use jungle_core::types::{animal, Color, Square};

/// What inspection alone says about a position, for the side to move.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum DenStatus {
    /// Nothing decided; no den threat to answer.
    Quiet,
    /// The side to move wins in exactly this many plies.
    WinIn(i32),
    /// The side to move loses in this many plies, whatever it does.
    LossIn(i32),
    /// An enemy stands on this trap of ours and must be captured this move.
    MustCapture(Square),
}

/// Can `us` step onto an enemy trap that no enemy piece can then reach?
///
/// The caller has checked that nothing threatens our own den.
#[inline]
fn free_trap_step(pos: &Position, us: Color) -> bool {
    let own = pos.occupancy(us);
    let enemy = pos.occupancy(us.flip());
    for trap in iter_squares(weakening_traps(us.index())) {
        let steppers = ADJACENT[trap as usize] & own;
        if steppers == 0 || ADJACENT[trap as usize] & enemy != 0 {
            continue;
        }
        match pos.piece_at(trap) {
            None => return true,
            // An enemy resting in its own trap keeps its full rank there.
            Some(guard) => {
                let takes = iter_squares(steppers).any(|from| {
                    let piece = pos.piece_at(from).expect("occupancy matches the mailbox");
                    can_capture(piece, guard, from, trap)
                });
                if takes {
                    return true;
                }
            }
        }
    }
    false
}

/// Classify the den race for the side to move. Costs a handful of word
/// operations in the common case of nobody being near a den.
#[inline]
pub fn den_status(pos: &Position) -> DenStatus {
    let us = pos.side_to_move();
    let own = pos.occupancy(us);
    let enemy = pos.occupancy(us.flip());

    if own & weakening_traps(us.index()) != 0 {
        return DenStatus::WinIn(1);
    }

    let invaders = enemy & home_traps(us.index());
    // With one ply left before the no-capture draw, any quiet move of ours ends
    // the game first, so the invader is no threat; let the search see to it.
    if invaders != 0 && pos.halfmove_clock() + 1 < FIFTY_MOVE_PLIES {
        if invaders & (invaders - 1) != 0 {
            return DenStatus::LossIn(2);
        }
        let square = invaders.trailing_zeros() as Square;
        return if ADJACENT[square as usize] & own == 0 {
            DenStatus::LossIn(2)
        } else {
            DenStatus::MustCapture(square)
        };
    }

    // The win takes two quiet plies before the den entry; the no-capture limit
    // must not fall due first.
    if invaders == 0 && pos.halfmove_clock() + 3 <= FIFTY_MOVE_PLIES && free_trap_step(pos, us) {
        return DenStatus::WinIn(3);
    }
    DenStatus::Quiet
}

/// Would the opponent have a den win by inspection if it were their move?
///
/// Passing (a null move) or standing pat is meaningless then.
#[inline]
pub fn opponent_threatens(pos: &Position) -> bool {
    let them = pos.side_to_move().flip();
    pos.occupancy(them) & weakening_traps(them.index()) != 0 || free_trap_step(pos, them)
}

/// A cheap test for "this side has at least one legal move". Exact.
pub fn has_move(pos: &Position) -> bool {
    use jungle_core::bitboard::{bb, own_den, RIVER};
    let us = pos.side_to_move();
    let own = pos.occupancy(us);
    let enemy = pos.occupancy(us.flip());
    let den = bb(own_den(us.index()));
    for from in iter_squares(own) {
        let mut open: Bitboard = ADJACENT[from as usize] & !own & !enemy & !den;
        if pos.square_of(jungle_core::types::Piece::new(us, animal::RAT)) != Some(from) {
            open &= !RIVER;
        }
        if open != 0 {
            return true;
        }
    }
    // Nobody can simply step: fall back to the real generator, which knows
    // captures and jumps.
    pos.has_legal_moves()
}

#[cfg(test)]
mod tests {
    use super::*;
    use jungle_core::types::{sq, Move, Piece};
    use jungle_core::{generate, DEN_BLACK, DEN_BLUE};

    struct Rng(u64);
    impl Rng {
        fn below(&mut self, n: usize) -> usize {
            self.0 ^= self.0 >> 12;
            self.0 ^= self.0 << 25;
            self.0 ^= self.0 >> 27;
            (self.0.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33) as usize % n
        }
    }

    /// Plain full-width search with the rules only: `Some(true)` if the side to
    /// move can force a win within `plies`, `Some(false)` if it is lost within
    /// `plies`, `None` otherwise.
    fn brute(pos: &mut Position, plies: i32) -> Option<bool> {
        if let Some(w) = pos.result() {
            return Some(w == pos.side_to_move());
        }
        let moves = generate(pos);
        if moves.is_empty() {
            return Some(false);
        }
        if plies == 0 {
            return None;
        }
        let mut all_lose = true;
        for &m in moves.as_slice() {
            pos.make(m);
            let r = brute(pos, plies - 1);
            pos.unmake();
            match r {
                Some(false) => return Some(true),
                Some(true) => {}
                None => all_lose = false,
            }
        }
        if all_lose {
            Some(false)
        } else {
            None
        }
    }

    /// Random sparse boards with pieces crowded round both dens: the place
    /// where the classifier has something to say.
    fn random_position(rng: &mut Rng) -> Position {
        let mut pos = Position::empty();
        for color in [Color::Blue, Color::Black] {
            for _ in 0..1 + rng.below(4) {
                let rank = 1 + rng.below(8) as u8;
                let piece = Piece::new(color, rank);
                if pos.square_of(piece).is_some() {
                    continue;
                }
                let rows = if rng.below(2) == 0 { 0 } else { 6 };
                let s = sq(1 + rng.below(5), rows + rng.below(3));
                if s == DEN_BLACK || s == DEN_BLUE || pos.piece_at(s).is_some() {
                    continue;
                }
                pos.place(s, piece);
            }
        }
        pos.set_side_to_move(if rng.below(2) == 0 {
            Color::Blue
        } else {
            Color::Black
        });
        pos
    }

    #[test]
    fn every_verdict_agrees_with_a_full_width_search() {
        let mut rng = Rng(0x1234_5678_9ABC_DEF1);
        let mut seen = [0usize; 4];
        for _ in 0..6_000 {
            let mut pos = random_position(&mut rng);
            if pos.occupancy(Color::Blue) == 0 || pos.occupancy(Color::Black) == 0 {
                continue;
            }
            match den_status(&pos) {
                DenStatus::WinIn(n) => {
                    seen[0] += 1;
                    assert_eq!(brute(&mut pos, n), Some(true), "{}", pos.to_board_string());
                }
                DenStatus::LossIn(n) => {
                    seen[1] += 1;
                    assert_eq!(brute(&mut pos, n), Some(false), "{}", pos.to_board_string());
                }
                DenStatus::MustCapture(square) => {
                    seen[2] += 1;
                    // Any other move loses to the den entry.
                    for &m in generate(&pos).as_slice() {
                        pos.make(m);
                        let reply = brute(&mut pos, 1);
                        pos.unmake();
                        if m.to() != square && reply != Some(false) {
                            assert_eq!(reply, Some(true), "{m} in {}", pos.to_board_string());
                        }
                    }
                }
                DenStatus::Quiet => {
                    seen[3] += 1;
                    // No verdict means no den entry is on; winning by taking
                    // the last enemy piece is the search's business.
                    let den = jungle_core::bitboard::enemy_den(pos.side_to_move().index());
                    assert!(generate(&pos).as_slice().iter().all(|m| m.to() != den));
                }
            }
        }
        assert!(
            seen.iter().all(|&n| n > 50),
            "every verdict must be exercised: {seen:?}"
        );
    }

    #[test]
    fn a_free_step_near_the_no_capture_limit_is_not_a_win() {
        let mut pos = Position::empty();
        pos.place(sq(3, 2), Piece::new(Color::Blue, animal::CAT));
        pos.place(sq(0, 8), Piece::new(Color::Black, animal::LION));
        assert_eq!(den_status(&pos), DenStatus::WinIn(3));
        pos.set_halfmove_clock(98);
        assert_eq!(den_status(&pos), DenStatus::Quiet);
        pos.set_halfmove_clock(97);
        assert_eq!(den_status(&pos), DenStatus::WinIn(3));

        // An invader nobody can reach wins, unless our next quiet move draws.
        let mut pos = Position::empty();
        pos.place(sq(3, 7), Piece::new(Color::Black, animal::CAT));
        pos.place(sq(0, 2), Piece::new(Color::Blue, animal::LION));
        assert_eq!(den_status(&pos), DenStatus::LossIn(2));
        pos.set_halfmove_clock(98);
        assert_eq!(den_status(&pos), DenStatus::LossIn(2));
        pos.set_halfmove_clock(99);
        assert_eq!(den_status(&pos), DenStatus::Quiet);
    }

    #[test]
    fn has_move_matches_the_generator() {
        let mut rng = Rng(0x9E37_79B9_7F4A_7C15);
        for _ in 0..200 {
            let mut pos = Position::startpos();
            for _ in 0..120 {
                let moves = generate(&pos);
                assert_eq!(has_move(&pos), !moves.is_empty());
                if moves.is_empty() || pos.result().is_some() {
                    break;
                }
                let m: Move = moves[rng.below(moves.len())];
                pos.make(m);
            }
        }
    }
}
