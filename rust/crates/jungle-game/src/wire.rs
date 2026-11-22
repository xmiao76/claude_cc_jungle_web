//! The Arena contract's data types, mirrored in plain Rust.
//!
//! These are the WIT `snapshot`, `piece`, `ply-move` and `phase` without the
//! generated bindings, so everything that consumes them -- adjudication, the
//! policy, the renderer -- is testable on the host. `jungle-arena` converts the
//! generated types to these at its boundary, and nothing else.
//!
//! **Snapshots come from outside and are validated**, never trusted:
//! `Position::place` asserts on a duplicate piece, and `Position::make`
//! validates nothing, so a malformed board fed straight in would trap -- and a
//! trap inside `choose-move` forfeits the game.

use jungle_core::position::{Position, FIFTY_MOVE_PLIES};
use jungle_core::types::{Move, Piece, NSQ};

use crate::side::Side;

/// Cells on the wire board: 7 columns x 9 rows, index `row * 7 + col`, which is
/// also the engine's `Square` numbering.
pub const BOARD_CELLS: usize = 63;

/// Animal names in rank order, rat (1) to elephant (8), as the WIT `animal`
/// enum orders them.
pub const ANIMALS: [&str; 8] = [
    "rat", "cat", "dog", "wolf", "leopard", "tiger", "lion", "elephant",
];

#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash)]
pub struct WirePiece {
    pub owner: Side,
    /// 1 (rat) ..= 8 (elephant). The WIT `animal` case index is `rank - 1`.
    pub rank: u8,
}

impl WirePiece {
    pub fn to_engine(self) -> Piece {
        Piece::new(self.owner.color(), self.rank)
    }

    pub fn from_engine(p: Piece) -> WirePiece {
        WirePiece {
            owner: Side::from_color(p.color()),
            rank: p.rank(),
        }
    }

    pub fn animal(self) -> &'static str {
        ANIMALS[(self.rank - 1) as usize]
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Phase {
    Playing,
    Won,
    Drawn,
    Forfeited,
}

impl Phase {
    pub const fn name(self) -> &'static str {
        match self {
            Phase::Playing => "playing",
            Phase::Won => "won",
            Phase::Drawn => "drawn",
            Phase::Forfeited => "forfeited",
        }
    }

    pub const fn is_terminal(self) -> bool {
        !matches!(self, Phase::Playing)
    }
}

/// One ply. `Ord` is lexicographic on `(src, dst)`, which is the order the
/// referee sorts every legal list in.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash, PartialOrd, Ord)]
pub struct PlyMove {
    pub src: u8,
    pub dst: u8,
}

impl PlyMove {
    pub const fn new(src: u8, dst: u8) -> PlyMove {
        PlyMove { src, dst }
    }

    pub fn to_engine(self) -> Move {
        Move::new(self.src, self.dst)
    }

    pub fn from_engine(m: Move) -> PlyMove {
        PlyMove {
            src: m.from(),
            dst: m.to(),
        }
    }

    pub fn in_bounds(self) -> bool {
        (self.src as usize) < BOARD_CELLS && (self.dst as usize) < BOARD_CELLS
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Snapshot {
    pub rev: u32,
    pub board: Vec<Option<WirePiece>>,
    pub first_side: Side,
    pub to_play: Side,
    pub history: Vec<PlyMove>,
    pub no_capture_plies: u32,
    pub status: Phase,
    pub winner: Option<Side>,
    pub reason: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WireError {
    BoardSize(usize),
    BadRank { square: usize, rank: u8 },
    DuplicatePiece { square: usize },
    IllegalMove(PlyMove),
    GameOver,
}

impl core::fmt::Display for WireError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            WireError::BoardSize(n) => write!(f, "board has {n} cells, expected {BOARD_CELLS}"),
            WireError::BadRank { square, rank } => write!(f, "bad rank {rank} on square {square}"),
            WireError::DuplicatePiece { square } => write!(f, "duplicate piece on square {square}"),
            WireError::IllegalMove(m) => write!(f, "illegal move {}->{}", m.src, m.dst),
            WireError::GameOver => write!(f, "the game is over"),
        }
    }
}

/// The wire board of an engine position.
pub fn board_of(pos: &Position) -> Vec<Option<WirePiece>> {
    (0..BOARD_CELLS)
        .map(|s| pos.piece_at(s as u8).map(WirePiece::from_engine))
        .collect()
}

impl Snapshot {
    /// Revision 0 of a game: the canonical layout, `first` to move.
    pub fn opening(first: Side) -> Snapshot {
        let pos = Position::startpos_with(first.color());
        Snapshot {
            rev: 0,
            board: board_of(&pos),
            first_side: first,
            to_play: first,
            history: Vec::new(),
            no_capture_plies: 0,
            status: Phase::Playing,
            winner: None,
            reason: String::new(),
        }
    }

    /// The position on the board alone: pieces, side to move and the
    /// no-capture counter. No game history, so no repetition keys.
    pub fn board_position(&self) -> Result<Position, WireError> {
        if self.board.len() != BOARD_CELLS {
            return Err(WireError::BoardSize(self.board.len()));
        }
        let mut pos = Position::empty();
        let mut seen = [false; 16];
        for (square, cell) in self.board.iter().enumerate() {
            let Some(piece) = cell else { continue };
            if !(1..=8).contains(&piece.rank) {
                return Err(WireError::BadRank {
                    square,
                    rank: piece.rank,
                });
            }
            let engine = piece.to_engine();
            if std::mem::replace(&mut seen[engine.index()], true) {
                return Err(WireError::DuplicatePiece { square });
            }
            pos.place(square as u8, engine);
        }
        pos.set_side_to_move(self.to_play.color());
        // Clamped to the draw threshold: any count from 100 up means the same
        // thing, and a huge one must not overflow the engine's u16 counter.
        pos.set_halfmove_clock(self.no_capture_plies.min(FIFTY_MOVE_PLIES as u32) as u16);
        Ok(pos)
    }

    /// The first `plies` moves of the history, replayed from the opening with
    /// every move checked for legality. `None` if any is illegal.
    pub fn replay(&self, plies: usize) -> Option<Position> {
        let mut pos = Position::startpos_with(self.first_side.color());
        for &m in self.history.iter().take(plies) {
            if !m.in_bounds()
                || !jungle_core::generate(&pos)
                    .as_slice()
                    .contains(&m.to_engine())
            {
                return None;
            }
            pos.make(m.to_engine());
        }
        Some(pos)
    }

    /// The position to search: the board, validated, and -- when the history
    /// replays legally to exactly that board -- the replayed game, which also
    /// carries the keys repetition detection needs. A history that disagrees
    /// with the board is ignored rather than trusted; the board is official.
    pub fn position(&self) -> Result<Position, WireError> {
        let official = self.board_position()?;
        if let Some(replayed) = self.replay(self.history.len()) {
            let same = (0..BOARD_CELLS as u8).all(|s| replayed.piece_at(s) == official.piece_at(s))
                && replayed.side_to_move() == official.side_to_move()
                && replayed.halfmove_clock() == official.halfmove_clock();
            if same {
                return Ok(replayed);
            }
        }
        Ok(official)
    }

    /// The move that produced this revision, if it was a move: a forfeit bumps
    /// the revision without adding one, and revision 0 has none. A move whose
    /// squares are off the board is not a move: callers index boards with it.
    pub fn last_move(&self) -> Option<PlyMove> {
        if self.rev as usize == self.history.len() {
            self.history.last().copied().filter(|m| m.in_bounds())
        } else {
            None
        }
    }
}

// The engine's square count and the wire's must never drift apart.
const _: () = assert!(NSQ == BOARD_CELLS);

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opening_round_trips_through_the_engine() {
        for first in [Side::Red, Side::Blue] {
            let s = Snapshot::opening(first);
            let p = s.position().unwrap();
            assert_eq!(board_of(&p), s.board);
            assert_eq!(Side::from_color(p.side_to_move()), first);
        }
    }

    #[test]
    fn malformed_boards_are_errors_not_panics() {
        let mut s = Snapshot::opening(Side::Red);
        s.board.pop();
        assert!(matches!(s.position(), Err(WireError::BoardSize(62))));

        let mut s = Snapshot::opening(Side::Red);
        s.board[30] = s.board[48]; // a second red rat
        assert!(matches!(
            s.position(),
            Err(WireError::DuplicatePiece { .. })
        ));

        let mut s = Snapshot::opening(Side::Red);
        s.board[30] = Some(WirePiece {
            owner: Side::Blue,
            rank: 9,
        });
        assert!(matches!(s.position(), Err(WireError::BadRank { .. })));
    }

    #[test]
    fn inconsistent_history_falls_back_to_the_board() {
        let mut s = Snapshot::opening(Side::Red);
        s.history = vec![PlyMove::new(0, 1)]; // not Red's move
        s.rev = 1;
        assert!(s.replay(1).is_none());
        let p = s.position().unwrap();
        assert_eq!(board_of(&p), s.board);
    }

    #[test]
    fn last_move_is_none_after_a_forfeit() {
        let mut s = Snapshot::opening(Side::Red);
        s.history = vec![PlyMove::new(42, 35)];
        s.rev = 1;
        assert_eq!(s.last_move(), Some(PlyMove::new(42, 35)));
        s.rev = 2; // forfeit: revision bumped, no move appended
        assert_eq!(s.last_move(), None);
        // An off-board "move" is never reported as the last move.
        s.history = vec![PlyMove::new(200, 3)];
        s.rev = 1;
        assert_eq!(s.last_move(), None);
    }

    #[test]
    fn huge_counters_are_clamped_not_overflowed() {
        let mut s = Snapshot::opening(Side::Red);
        s.no_capture_plies = u32::MAX;
        let mut p = s.position().unwrap();
        assert_eq!(p.halfmove_clock(), 100);
        let m = jungle_core::generate(&p).as_slice()[0];
        p.make(m); // would overflow a clamped u16::MAX in a debug build
        assert_eq!(p.halfmove_clock(), 101);
    }
}
