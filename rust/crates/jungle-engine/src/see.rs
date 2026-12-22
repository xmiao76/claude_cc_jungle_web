//! Static exchange evaluation: who comes out ahead once both sides have
//! finished capturing on one square.
//!
//! Jungle's exchanges are not chess's: a lion or tiger may strike across the
//! river, a rat takes the elephant that cannot take it back, and a piece on an
//! enemy trap falls to anything. Legality is therefore always asked of
//! [`can_capture`] instead of being read off the ranks.

use jungle_core::bitboard::{bb, enemy_den, iter_squares, Bitboard, ADJACENT, JUMPS};
use jungle_core::position::Position;
use jungle_core::rules::can_capture;
use jungle_core::types::{animal, Color, Move, Piece, Square};

pub type Values = [i32; 9];

fn cheapest_attacker(
    pos: &Position,
    square: Square,
    side: Color,
    removed: Bitboard,
    target: Piece,
    values: &Values,
) -> Option<(Square, Piece)> {
    let own = pos.occupancy(side) & !removed;
    let mut reach = ADJACENT[square as usize] & own;
    // Jumps are symmetric: the squares reachable by a leap from here are
    // exactly those a leaper could strike from. A rat already spent in the
    // exchange blocks nobody.
    let s = square as usize;
    for k in 0..JUMPS.n[s] as usize {
        let from = JUMPS.to[s][k];
        if own & bb(from) == 0 || JUMPS.path[s][k] & pos.rats() & !removed != 0 {
            continue;
        }
        let rank = pos.piece_at(from).map_or(0, |p| p.rank());
        if rank == animal::LION || (rank == animal::TIGER && !JUMPS.vertical[s][k]) {
            reach |= bb(from);
        }
    }
    iter_squares(reach)
        .filter_map(|from| {
            let piece = pos.piece_at(from)?;
            can_capture(piece, target, from, square).then_some((from, piece))
        })
        .min_by_key(|(_, p)| values[p.rank() as usize])
}

/// Is the exchange started by `mv` worth at least `threshold` to the mover?
///
/// Works for quiet moves too: then it asks whether the piece is safe where it
/// lands.
pub fn see_ge(pos: &Position, mv: Move, values: &Values, threshold: i32) -> bool {
    let to = mv.to();
    let mover = pos.piece_at(mv.from()).expect("a move needs a mover");
    if to == enemy_den(mover.color().index()) {
        return true;
    }
    // `balance` is the mover's side's result so far, less the threshold.
    let mut balance = pos.piece_at(to).map_or(0, |p| values[p.rank() as usize]) - threshold;
    if balance < 0 {
        return false;
    }
    balance -= values[mover.rank() as usize];
    if balance >= 0 {
        return true;
    }
    let mut on_square = mover;
    let mut removed = bb(mv.from());
    let mut side = mover.color().flip();
    loop {
        let Some((from, piece)) = cheapest_attacker(pos, to, side, removed, on_square, values)
        else {
            // `side` cannot continue: the other side keeps what it has.
            return side != mover.color();
        };
        removed |= bb(from);
        on_square = piece;
        side = side.flip();
        balance = -balance - 1 - values[piece.rank() as usize];
        if balance >= 0 {
            // Even losing the capturing piece, the side that just captured is
            // ahead.
            return side != mover.color();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::params::Params;
    use jungle_core::generate;
    use jungle_core::types::sq;

    /// The exchange by exhaustive minimax on the one square, cheapest attacker
    /// first, each side free to stop. The definition `see_ge` must match.
    fn exchange(pos: &Position, mv: Move, v: &Values) -> i32 {
        fn best(
            pos: &Position,
            to: Square,
            side: Color,
            removed: Bitboard,
            on: Piece,
            v: &Values,
        ) -> i32 {
            match cheapest_attacker(pos, to, side, removed, on, v) {
                None => 0,
                Some((from, piece)) => {
                    let gain = v[on.rank() as usize]
                        - best(pos, to, side.flip(), removed | bb(from), piece, v);
                    gain.max(0)
                }
            }
        }
        let mover = pos.piece_at(mv.from()).unwrap();
        let won = pos.piece_at(mv.to()).map_or(0, |p| v[p.rank() as usize]);
        won - best(pos, mv.to(), mover.color().flip(), bb(mv.from()), mover, v)
    }

    #[test]
    fn agrees_with_exhaustive_exchanges_over_random_play() {
        let values = Params::default().piece_values();
        let mut rng = 0xDEAD_BEEF_CAFE_F00Du64;
        let mut captures = 0;
        for _ in 0..400 {
            let mut pos = Position::startpos();
            for _ in 0..100 {
                let moves = generate(&pos);
                if moves.is_empty() || pos.result().is_some() {
                    break;
                }
                for &m in moves.as_slice() {
                    if m.to() == enemy_den(pos.side_to_move().index()) {
                        continue;
                    }
                    let exact = exchange(&pos, m, &values);
                    captures += pos.piece_at(m.to()).is_some() as usize;
                    for t in [-300, -1, 0, 1, 150, exact, exact + 1] {
                        assert_eq!(
                            see_ge(&pos, m, &values, t),
                            exact >= t,
                            "{m} exact {exact} threshold {t} in {}",
                            pos.to_board_string()
                        );
                    }
                }
                rng ^= rng >> 12;
                rng ^= rng << 25;
                rng ^= rng >> 27;
                pos.make(
                    moves[(rng.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33) as usize % moves.len()],
                );
            }
        }
        assert!(captures > 1000);
    }

    #[test]
    fn a_rat_takes_an_elephant_and_keeps_the_square() {
        let v = Params::default().piece_values();
        let mut pos = Position::empty();
        pos.place(sq(0, 6), Piece::new(Color::Blue, animal::RAT));
        pos.place(sq(1, 6), Piece::new(Color::Black, animal::ELEPHANT));
        let mv = Move::new(sq(0, 6), sq(1, 6));
        assert!(see_ge(&pos, mv, &v, v[8]));
        assert!(!see_ge(&pos, mv, &v, v[8] + 1));
    }
}
