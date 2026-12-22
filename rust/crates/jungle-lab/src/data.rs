//! Training records: one quiet position with what a search thought of it and
//! how the game ended.

use std::io::{BufWriter, Read, Write};

use jungle_core::position::Position;
use jungle_core::types::{Color, Move, Piece, Square, GONE};

pub const RECORD: usize = 24;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Record {
    /// Square of each piece, 255 if captured.
    pub squares: [u8; 16],
    /// Search score for the side to move.
    pub score: i16,
    /// The move the search chose, `from | to << 6`.
    pub best: u16,
    /// Game result for the side to move: 0 lost, 1 drawn, 2 won.
    pub result: u8,
    /// 0 when Blue (the bottom side) is to move.
    pub stm: u8,
    pub clock: u8,
    pub ply: u8,
}

impl Record {
    pub fn new(pos: &Position, score: i32, best: Move, ply: usize) -> Record {
        let mut squares = [GONE; 16];
        for (p, s) in squares.iter_mut().enumerate() {
            if let Some(q) = pos.square_of(Piece(p as u8)) {
                *s = q;
            }
        }
        Record {
            squares,
            score: score as i16,
            best: best.0,
            result: 1,
            stm: pos.side_to_move().index() as u8,
            clock: pos.halfmove_clock().min(255) as u8,
            ply: ply.min(255) as u8,
        }
    }

    pub fn position(&self) -> Position {
        let mut pos = Position::empty();
        for (p, &s) in self.squares.iter().enumerate() {
            if s != GONE {
                pos.place(s as Square, Piece(p as u8));
            }
        }
        pos.set_side_to_move(Color::from_index(self.stm as usize));
        pos.set_halfmove_clock(self.clock as u16);
        pos
    }

    pub fn to_bytes(self) -> [u8; RECORD] {
        let mut b = [0u8; RECORD];
        b[..16].copy_from_slice(&self.squares);
        b[16..18].copy_from_slice(&self.score.to_le_bytes());
        b[18..20].copy_from_slice(&self.best.to_le_bytes());
        b[20..].copy_from_slice(&[self.result, self.stm, self.clock, self.ply]);
        b
    }

    pub fn from_bytes(b: &[u8]) -> Record {
        Record {
            squares: b[..16].try_into().unwrap(),
            score: i16::from_le_bytes([b[16], b[17]]),
            best: u16::from_le_bytes([b[18], b[19]]),
            result: b[20],
            stm: b[21],
            clock: b[22],
            ply: b[23],
        }
    }
}

pub fn append(path: &str, records: &[Record]) -> Result<(), String> {
    let file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| format!("{path}: {e}"))?;
    let mut out = BufWriter::new(file);
    for r in records {
        out.write_all(&r.to_bytes())
            .map_err(|e| format!("{path}: {e}"))?;
    }
    out.flush().map_err(|e| format!("{path}: {e}"))
}

/// Read one or more files, comma separated.
pub fn load(paths: &str) -> Result<Vec<Record>, String> {
    let mut all = Vec::new();
    for path in paths.split(',') {
        let mut raw = Vec::new();
        std::fs::File::open(path)
            .and_then(|mut f| f.read_to_end(&mut raw))
            .map_err(|e| format!("{path}: {e}"))?;
        all.extend(raw.chunks_exact(RECORD).map(Record::from_bytes));
    }
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_record_round_trips() {
        let mut pos = Position::startpos();
        let m = jungle_core::generate(&pos)[3];
        pos.make(m);
        let r = Record::new(&pos, -321, m, 7);
        let back = Record::from_bytes(&r.to_bytes());
        assert_eq!(r, back);
        assert_eq!(back.position().key(), pos.key());
        assert_eq!(back.position().halfmove_clock(), 1);
    }
}
