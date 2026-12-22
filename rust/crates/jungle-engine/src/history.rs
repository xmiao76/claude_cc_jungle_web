//! What the search has learned about moves: which ones tend to cause cutoffs.
//!
//! Every piece is unique, so "this piece to that square" names a move almost
//! completely, and the tables stay small enough to clear before every move --
//! the Arena requires each decision to be independent of earlier ones.

use jungle_core::position::Position;
use jungle_core::types::{Color, Move, NSQ};

const PIECES: usize = 16;
const PIECE_TO: usize = PIECES * NSQ;
/// History values stay within plus or minus this.
pub const HISTORY_LIMIT: i32 = 16_384;

const CORRECTIONS: usize = 4096;
const CORRECTION_LIMIT: i32 = 16_384;
/// A stored correction of this size is one evaluation unit.
const CORRECTION_GRAIN: i32 = 32;

/// `piece * 63 + square`: the key of a move in every table here.
#[inline(always)]
pub fn piece_to(pos: &Position, mv: Move) -> usize {
    pos.piece_at(mv.from())
        .expect("a move needs a mover")
        .index()
        * NSQ
        + mv.to() as usize
}

pub struct History {
    quiet: Vec<i16>,
    /// `[side][from][to]`: tells apart the ways of reaching a square.
    butterfly: Vec<i16>,
    /// `[earlier move][this move]`, for the opponent's last move and our own
    /// one before it, sharing one table.
    continuation: Vec<i16>,
    /// `[piece-to][captured rank]`
    capture: Vec<i16>,
    corrections: Vec<i16>,
}

/// Move `h` towards the bonus's sign, by less the further it already is.
#[inline(always)]
fn nudge(h: &mut i16, bonus: i32) {
    let v = *h as i32;
    *h = (v + bonus - v * bonus.abs() / HISTORY_LIMIT) as i16;
}

impl Default for History {
    fn default() -> Self {
        History::new()
    }
}

impl History {
    pub fn new() -> History {
        History {
            quiet: vec![0; PIECE_TO],
            butterfly: vec![0; 2 * NSQ * NSQ],
            continuation: vec![0; PIECE_TO * PIECE_TO],
            capture: vec![0; PIECE_TO * 9],
            corrections: vec![0; 2 * CORRECTIONS],
        }
    }

    pub fn clear(&mut self) {
        for table in [
            &mut self.quiet,
            &mut self.butterfly,
            &mut self.continuation,
            &mut self.capture,
            &mut self.corrections,
        ] {
            table.fill(0);
        }
    }

    #[inline(always)]
    fn fly(side: Color, mv: Move) -> usize {
        (side.index() * NSQ + mv.from() as usize) * NSQ + mv.to() as usize
    }

    /// Ordering score of a quiet move. `context` holds the piece-to keys of
    /// the moves one and two plies back.
    #[inline(always)]
    pub fn quiet_score(
        &self,
        side: Color,
        key: usize,
        mv: Move,
        context: [Option<usize>; 2],
        cont_weight: i32,
    ) -> i32 {
        let mut s = self.quiet[key] as i32 + self.butterfly[Self::fly(side, mv)] as i32;
        for c in context.into_iter().flatten() {
            s += self.continuation[c * PIECE_TO + key] as i32 * cont_weight / 128;
        }
        s
    }

    pub fn update_quiet(
        &mut self,
        side: Color,
        key: usize,
        mv: Move,
        context: [Option<usize>; 2],
        bonus: i32,
    ) {
        nudge(&mut self.quiet[key], bonus);
        nudge(&mut self.butterfly[Self::fly(side, mv)], bonus);
        for c in context.into_iter().flatten() {
            nudge(&mut self.continuation[c * PIECE_TO + key], bonus);
        }
    }

    #[inline(always)]
    pub fn capture_score(&self, key: usize, victim_rank: u8) -> i32 {
        self.capture[key * 9 + victim_rank as usize] as i32
    }

    pub fn update_capture(&mut self, key: usize, victim_rank: u8, bonus: i32) {
        nudge(&mut self.capture[key * 9 + victim_rank as usize], bonus);
    }

    /// Which pieces are alive: the error an evaluation makes is largely a
    /// property of the material, so corrections are kept per material balance.
    #[inline(always)]
    fn correction_key(pos: &Position) -> usize {
        let mut alive = 0u64;
        for p in 0..16u8 {
            alive |= (pos.square_of(jungle_core::types::Piece(p)).is_some() as u64) << p;
        }
        let h = (alive.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 52) as usize % CORRECTIONS;
        pos.side_to_move().index() * CORRECTIONS + h
    }

    #[inline(always)]
    pub fn correction(&self, pos: &Position) -> i32 {
        self.corrections[Self::correction_key(pos)] as i32 / CORRECTION_GRAIN
    }

    pub fn update_correction(&mut self, pos: &Position, error: i32, depth: i32) {
        let slot = &mut self.corrections[Self::correction_key(pos)];
        let weight = (depth + 1).min(16);
        let target = error * CORRECTION_GRAIN;
        let v = (*slot as i32 * (256 - weight) + target * weight) / 256;
        *slot = v.clamp(-CORRECTION_LIMIT, CORRECTION_LIMIT) as i16;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_saturates_instead_of_overflowing() {
        let mut h = 0i16;
        for _ in 0..10_000 {
            nudge(&mut h, 2_000);
        }
        assert!(h as i32 <= HISTORY_LIMIT && h > 15_000);
        for _ in 0..10_000 {
            nudge(&mut h, -2_000);
        }
        assert!(h as i32 >= -HISTORY_LIMIT && h < -15_000);
    }

    #[test]
    fn corrections_converge_on_a_steady_error() {
        let mut h = History::new();
        let pos = Position::startpos();
        for _ in 0..500 {
            h.update_correction(&pos, 40, 10);
        }
        assert!((h.correction(&pos) - 40).abs() <= 2);
        h.clear();
        assert_eq!(h.correction(&pos), 0);
    }
}
