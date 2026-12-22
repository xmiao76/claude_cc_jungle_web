//! Move ordering: score every move once, then hand them out best first.

use jungle_core::types::{Move, MoveList, MAX_MOVES};

/// A move list scored for ordering, consumed best first.
pub(super) struct Picker {
    pub moves: MoveList,
    pub scores: [i32; MAX_MOVES],
    pub next: usize,
}

pub(super) const TABLE_MOVE: i32 = 1 << 30;
pub(super) const GOOD_CAPTURE: i32 = 1 << 26;
pub(super) const KILLER: i32 = 1 << 22;
pub(super) const BAD_CAPTURE: i32 = -(1 << 26);

impl Picker {
    pub fn next(&mut self) -> Option<(Move, i32)> {
        let n = self.moves.len();
        if self.next >= n {
            return None;
        }
        let mut best = self.next;
        for i in self.next + 1..n {
            if self.scores[i] > self.scores[best] {
                best = i;
            }
        }
        // Rotate rather than swap, so equal scores keep their generation order.
        let (mv, score) = (self.moves[best], self.scores[best]);
        for i in (self.next..best).rev() {
            self.moves.swap(i, i + 1);
            self.scores[i + 1] = self.scores[i];
        }
        self.scores[self.next] = score;
        self.next += 1;
        Some((mv, score))
    }
}
