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

/// A validated engine position from a wire board, with no history.
fn position_of(
    board: &[Option<WirePiece>],
    to_play: Side,
    halfmove: u16,
) -> Result<Position, WireError> {
    if board.len() != BOARD_CELLS {
        return Err(WireError::BoardSize(board.len()));
    }
    let mut pos = Position::empty();
    let mut seen = [false; 16];
    for (square, cell) in board.iter().enumerate() {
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
    pos.set_side_to_move(to_play.color());
    pos.set_halfmove_clock(halfmove);
    Ok(pos)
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
        position_of(&self.board, self.to_play, self.clamped_counter())
    }

    /// Clamped to the draw threshold: any count from 100 up means the same
    /// thing, and a huge one must not overflow the engine's u16 counter.
    fn clamped_counter(&self) -> u16 {
        self.no_capture_plies.min(FIFTY_MOVE_PLIES as u32) as u16
    }

    /// The first `plies` moves of the history, replayed from the opening with
    /// every move checked for legality. `None` if any is illegal. The renderer
    /// animates a move from the position before it with this; adjudication and
    /// search use [`Snapshot::position`].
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

    /// The position to search or adjudicate: the official board, validated,
    /// carrying the keys of every position since the last capture -- the only
    /// ones that can repeat it, which is what the `desktop-jungle-v2` threefold
    /// rule and the search's repetition check read. A history that disagrees
    /// with the board is ignored rather than trusted; the board is official.
    pub fn position(&self) -> Result<Position, WireError> {
        let official = self.board_position()?;
        Ok(self.rewound(&official).unwrap_or(official))
    }

    /// The official position rebuilt through its no-capture window.
    ///
    /// The last `n = min(counter, history)` plies captured nothing (that is
    /// what the counter counts), so each is undone exactly by moving the piece
    /// back from `dst` to `src` -- river steps and jumps included. Undo them on
    /// the wire board, then make them forward again on a fresh `Position`, each
    /// checked against the legal list, so the engine records their keys. This
    /// needs no replay from the opening, so a synthetic start (a test board, a
    /// referee's sparse position) carries its keys exactly as a real game does.
    /// `None` on anything inconsistent.
    fn rewound(&self, official: &Position) -> Option<Position> {
        let clamped = self.clamped_counter() as usize;
        let n = clamped.min(self.history.len());
        if n == 0 {
            return None;
        }
        let window = &self.history[self.history.len() - n..];
        let mut board = self.board.clone();
        for m in window.iter().rev() {
            if !m.in_bounds() {
                return None;
            }
            let (src, dst) = (m.src as usize, m.dst as usize);
            if board[dst].is_none() || board[src].is_some() {
                return None;
            }
            board[src] = board[dst].take();
        }
        // The side to move flips every ply.
        let start = if n % 2 == 0 {
            self.to_play
        } else {
            self.to_play.opponent()
        };
        let mut pos = position_of(&board, start, (clamped - n) as u16).ok()?;
        for m in window {
            let mv = m.to_engine();
            let quiet = pos.piece_at(m.dst).is_none();
            if !quiet || !jungle_core::generate(&pos).as_slice().contains(&mv) {
                return None;
            }
            pos.make(mv);
        }
        let same = (0..BOARD_CELLS as u8).all(|s| pos.piece_at(s) == official.piece_at(s))
            && pos.side_to_move() == official.side_to_move()
            && pos.halfmove_clock() == official.halfmove_clock();
        same.then_some(pos)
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

    /// The brief's sparse shuffle: red cat 42, blue dog 6, red to move.
    fn shuffle_start(quiet: u32) -> Snapshot {
        let mut s = Snapshot::opening(Side::Red);
        s.board = vec![None; BOARD_CELLS];
        s.board[42] = Some(WirePiece {
            owner: Side::Red,
            rank: 2,
        });
        s.board[6] = Some(WirePiece {
            owner: Side::Blue,
            rank: 3,
        });
        s.no_capture_plies = quiet;
        s
    }

    /// Commit `m` the way a referee does, without the adjudication under test.
    fn push(s: &Snapshot, m: PlyMove) -> Snapshot {
        let mut pos = s.position().unwrap();
        pos.make(m.to_engine());
        let mut next = s.clone();
        next.rev += 1;
        next.board = board_of(&pos);
        next.to_play = s.to_play.opponent();
        next.history.push(m);
        next.no_capture_plies = pos.halfmove_clock() as u32;
        next
    }

    const SHUFFLE: [(u8, u8); 8] = [
        (42, 43),
        (6, 5),
        (43, 42),
        (5, 6),
        (42, 43),
        (6, 5),
        (43, 42),
        (5, 6),
    ];

    #[test]
    fn a_synthetic_start_carries_its_repetition_keys() {
        for quiet in [0, 92] {
            let mut s = shuffle_start(quiet);
            let mut counts = Vec::new();
            for (a, b) in SHUFFLE {
                s = push(&s, PlyMove::new(a, b));
                let p = s.position().unwrap();
                assert_eq!(board_of(&p), s.board);
                assert_eq!(p.halfmove_clock() as u32, s.no_capture_plies.min(100));
                counts.push(p.repetitions());
            }
            assert_eq!(counts, [1, 1, 1, 2, 2, 2, 2, 3], "quiet {quiet}");
        }
    }

    #[test]
    fn rewinding_agrees_with_replaying_a_real_game() {
        // Seeded games, a third of whose moves step back, so the window holds
        // repeats. After every ply the rewound position must give the same
        // repetition answers as a full replay from the opening.
        let mut rng = crate::rng::SplitMix64::new(99);
        let mut repeats = 0;
        for g in 0..60 {
            let first = if g % 2 == 0 { Side::Red } else { Side::Blue };
            let mut s = Snapshot::opening(first);
            for _ in 0..150 {
                let pos = s.position().unwrap();
                if pos.is_terminal() || pos.repetitions() >= 3 {
                    break;
                }
                let legal = crate::adjudicate::legal_moves(&pos);
                let back = (s.history.len() >= 2)
                    .then(|| {
                        let m = s.history[s.history.len() - 2];
                        PlyMove::new(m.dst, m.src)
                    })
                    .filter(|m| legal.contains(m));
                let m = match back {
                    Some(b) if rng.below(3) == 0 => b,
                    _ => legal[rng.below(legal.len() as u64) as usize],
                };
                s = push(&s, m);
                let rewound = s.position().unwrap();
                let replayed = s.replay(s.history.len()).unwrap();
                assert_eq!(rewound.key(), replayed.key());
                assert_eq!(rewound.halfmove_clock(), replayed.halfmove_clock());
                assert_eq!(rewound.repetitions(), replayed.repetitions());
                assert_eq!(rewound.is_repetition(), replayed.is_repetition());
                if rewound.repetitions() > 1 {
                    repeats += 1;
                }
            }
        }
        assert!(repeats > 50, "too few repeats exercised: {repeats}");
    }

    #[test]
    fn an_inconsistent_window_falls_back_to_the_bare_board() {
        let mut s = push(&shuffle_start(0), PlyMove::new(42, 43));
        s = push(&s, PlyMove::new(6, 5));
        // A history move that never happened: the cat is not where it says.
        s.history[0] = PlyMove::new(41, 43);
        let p = s.position().unwrap();
        assert_eq!(board_of(&p), s.board);
        assert_eq!(p.halfmove_clock(), 2);
        // A move that is not legal where the rewind puts it: the cat cannot
        // have come from 41 and also left from 42.
        let mut j = shuffle_start(0);
        j = push(&j, PlyMove::new(42, 43));
        j.history[0] = PlyMove::new(42, 44); // not one step: illegal
        j.board[43] = None;
        j.board[44] = Some(WirePiece {
            owner: Side::Red,
            rank: 2,
        });
        let p = j.position().unwrap();
        assert_eq!(board_of(&p), j.board);
        assert_eq!(p.repetitions(), 1, "no keys from an illegal history");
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
