//! The learned evaluation: a small, efficiently updatable neural network.
//!
//! ```text
//!   1008 inputs per side        accumulator        hidden layers
//!   (16 pieces x 63 squares) -> L1 x 2 (i16)  ->  L2 -> L3 -> 1   (f32)
//!                                 pairwise product
//! ```
//!
//! Every piece in Jungle is unique, so a position is exactly "which square, if
//! any, does each of sixteen pieces stand on": 1008 binary inputs of which at
//! most sixteen are set. The first layer is a sum of the rows for the pieces
//! present, kept up to date move by move rather than recomputed.
//!
//! The board is looked at twice, once from each side, with Black's view
//! mirrored top to bottom so both sides see themselves at the bottom. The side
//! to move's half always comes first, which is how the network knows whose
//! turn it is.
//!
//! **Determinism.** The accumulator is integer arithmetic. The layers above it
//! are `f32`, evaluated in one fixed order with no fused or relaxed operations,
//! so native and WebAssembly builds produce the same bits. The Arena needs
//! that: the same inputs must always choose the same move.

use jungle_core::bitboard::iter_squares;
use jungle_core::position::Position;
use jungle_core::types::{Color, Square, EMPTY, NSQ};

/// Inputs seen by one side.
pub const INPUTS: usize = 16 * NSQ;
/// Fixed-point scale of the accumulator: 1.0 is stored as this.
pub const FT_SCALE: f32 = 256.0;
/// Accumulator activations saturate here (1.0 in network units).
const CLIP: i16 = 255;
/// Evaluation units per logit: `win probability = 1 / (1 + exp(-eval / 400))`.
pub const EVAL_SCALE: f32 = 400.0;
/// No static evaluation reaches the mate scale.
pub const EVAL_LIMIT: i32 = 15_000;

pub const L2: usize = 16;
pub const L3: usize = 32;
/// Separate output layers by how many pieces are left on the board.
pub const BUCKETS: usize = 4;

const MAGIC: &[u8; 4] = b"JNN2";

/// The output layers used when `pieces` pieces are on the board.
#[inline(always)]
pub const fn bucket_of(pieces: u32) -> usize {
    // 2-5, 6-9, 10-13, 14-16
    let b = (pieces.saturating_sub(2) / 4) as usize;
    if b >= BUCKETS {
        BUCKETS - 1
    } else {
        b
    }
}

/// Input index of `piece` on `square` as seen by side `view`.
#[inline(always)]
pub const fn feature(view: usize, piece: u8, square: Square) -> usize {
    if view == 0 {
        piece as usize * NSQ + square as usize
    } else {
        // Own pieces first, own side at the bottom: swap colours, flip rows.
        let (row, col) = (square as usize / 7, square as usize % 7);
        (piece ^ 8) as usize * NSQ + (8 - row) * 7 + col
    }
}

#[derive(Clone)]
struct Head {
    /// `[input][L2]`: stored by input so the sum runs down columns, which
    /// vectorizes without reordering any addition.
    w1: Vec<f32>,
    b1: [f32; L2],
    w2: Vec<f32>,
    b2: [f32; L3],
    w3: [f32; L3],
    b3: f32,
}

#[derive(Clone)]
pub struct Network {
    l1: usize,
    /// `[feature][l1]`, fixed point.
    ft: Vec<i16>,
    ft_bias: Vec<i16>,
    heads: Vec<Head>,
}

/// Reads little-endian numbers off the front of a byte slice.
struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    fn bytes(&mut self, n: usize) -> Result<&'a [u8], String> {
        if self.0.len() < n {
            return Err("network file is truncated".into());
        }
        let (head, rest) = self.0.split_at(n);
        self.0 = rest;
        Ok(head)
    }
    fn u32(&mut self) -> Result<u32, String> {
        Ok(u32::from_le_bytes(self.bytes(4)?.try_into().unwrap()))
    }
    fn i16s(&mut self, n: usize) -> Result<Vec<i16>, String> {
        let raw = self.bytes(n * 2)?;
        Ok(raw
            .chunks_exact(2)
            .map(|b| i16::from_le_bytes([b[0], b[1]]))
            .collect())
    }
    fn f32s(&mut self, n: usize) -> Result<Vec<f32>, String> {
        let raw = self.bytes(n * 4)?;
        Ok(raw
            .chunks_exact(4)
            .map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
            .collect())
    }
}

impl Network {
    /// Parse the format `jungle-lab train` writes.
    pub fn from_bytes(data: &[u8]) -> Result<Network, String> {
        let mut r = Reader(data);
        if r.bytes(4)? != MAGIC {
            return Err("not a jungle network file".into());
        }
        let (l1, l2, l3, buckets) = (r.u32()?, r.u32()?, r.u32()?, r.u32()?);
        if (l2 as usize, l3 as usize, buckets as usize) != (L2, L3, BUCKETS) {
            return Err(format!("unsupported network shape {l2}/{l3}/{buckets}"));
        }
        let l1 = l1 as usize;
        if l1 == 0 || l1 % 32 != 0 || l1 > 4096 {
            return Err(format!("unsupported accumulator width {l1}"));
        }
        let ft = r.i16s(INPUTS * l1)?;
        let ft_bias = r.i16s(l1)?;
        let mut heads = Vec::with_capacity(BUCKETS);
        for _ in 0..BUCKETS {
            heads.push(Head {
                w1: r.f32s(l1 * L2)?,
                b1: r.f32s(L2)?.try_into().unwrap(),
                w2: r.f32s(L2 * L3)?,
                b2: r.f32s(L3)?.try_into().unwrap(),
                w3: r.f32s(L3)?.try_into().unwrap(),
                b3: r.f32s(1)?[0],
            });
        }
        if !r.0.is_empty() {
            return Err("trailing bytes in the network file".into());
        }
        Ok(Network {
            l1,
            ft,
            ft_bias,
            heads,
        })
    }

    /// Accumulator width per side.
    pub fn width(&self) -> usize {
        self.l1
    }

    #[inline(always)]
    fn row(&self, feature: usize) -> &[i16] {
        &self.ft[feature * self.l1..(feature + 1) * self.l1]
    }

    /// Build both accumulators from nothing.
    fn refresh(&self, pos: &Position, out: &mut [i16]) {
        for view in 0..2 {
            let acc = &mut out[view * self.l1..(view + 1) * self.l1];
            acc.copy_from_slice(&self.ft_bias);
            for s in iter_squares(pos.all_occupancy()) {
                let piece = pos.piece_at(s).expect("occupancy matches the mailbox");
                for (a, w) in acc.iter_mut().zip(self.row(feature(view, piece.0, s))) {
                    *a = a.wrapping_add(*w);
                }
            }
        }
    }

    /// Derive the accumulators after a move from those before it.
    fn update(&self, before: &[i16], after: &mut [i16], d: Delta) {
        for view in 0..2 {
            let (lo, hi) = (view * self.l1, (view + 1) * self.l1);
            let src = &before[lo..hi];
            let dst = &mut after[lo..hi];
            let sub = self.row(feature(view, d.piece, d.from));
            let add = self.row(feature(view, d.piece, d.to));
            if d.captured == EMPTY {
                for (((o, i), s), a) in dst.iter_mut().zip(src).zip(sub).zip(add) {
                    *o = i.wrapping_sub(*s).wrapping_add(*a);
                }
            } else {
                let gone = self.row(feature(view, d.captured, d.to));
                for ((((o, i), s), a), g) in dst.iter_mut().zip(src).zip(sub).zip(add).zip(gone) {
                    *o = i.wrapping_sub(*s).wrapping_add(*a).wrapping_sub(*g);
                }
            }
        }
    }

    /// The layers above the accumulator, from the side to move's view.
    fn forward(&self, acc: &[i16], stm: usize, bucket: usize) -> f32 {
        let head = &self.heads[bucket];
        let half = self.l1 / 2;
        // Clip, then multiply each half of a side's accumulator with the other:
        // the layer can express "this and that" without a wider net.
        let mut z1 = head.b1;
        for (slot, view) in [stm, stm ^ 1].into_iter().enumerate() {
            let side = &acc[view * self.l1..(view + 1) * self.l1];
            let (a, b) = side.split_at(half);
            let w = &head.w1[slot * half * L2..(slot + 1) * half * L2];
            for ((x, y), w) in a.iter().zip(b).zip(w.chunks_exact(L2)) {
                let p = (*x).clamp(0, CLIP) as i32 * (*y).clamp(0, CLIP) as i32;
                if p == 0 {
                    continue;
                }
                let v = p as f32 * (1.0 / (FT_SCALE * FT_SCALE));
                for (z, w) in z1.iter_mut().zip(w) {
                    *z += v * *w;
                }
            }
        }
        let mut z2 = head.b2;
        for (z, w) in z1.iter().zip(head.w2.chunks_exact(L3)) {
            let v = z.clamp(0.0, 1.0);
            for (o, w) in z2.iter_mut().zip(w) {
                *o += v * *w;
            }
        }
        let mut out = head.b3;
        for (z, w) in z2.iter().zip(&head.w3) {
            out += z.clamp(0.0, 1.0) * *w;
        }
        out
    }

    /// Evaluate a position from scratch, in evaluation units, for the side to
    /// move. The search uses [`AccumulatorStack`] instead.
    pub fn evaluate(&self, pos: &Position) -> i32 {
        let mut acc = vec![0i16; self.l1 * 2];
        self.refresh(pos, &mut acc);
        self.score(&acc, pos)
    }

    #[inline(always)]
    fn score(&self, acc: &[i16], pos: &Position) -> i32 {
        let bucket = bucket_of(pos.all_occupancy().count_ones());
        let out = self.forward(acc, pos.side_to_move().index(), bucket);
        ((out * EVAL_SCALE) as i32).clamp(-EVAL_LIMIT, EVAL_LIMIT)
    }
}

/// What one move changed, enough to update an accumulator.
#[derive(Clone, Copy)]
struct Delta {
    piece: u8,
    from: Square,
    to: Square,
    captured: u8,
}

const NO_CHANGE: Delta = Delta {
    piece: EMPTY,
    from: 0,
    to: 0,
    captured: EMPTY,
};

/// The accumulators along the current search path, updated lazily: a node that
/// is never evaluated never pays for its update.
pub struct AccumulatorStack {
    width: usize,
    /// `[ply][2 * width]`
    values: Vec<i16>,
    deltas: Vec<Delta>,
    ready: Vec<bool>,
    top: usize,
}

impl AccumulatorStack {
    pub fn new(net: &Network, plies: usize) -> AccumulatorStack {
        AccumulatorStack {
            width: net.l1,
            values: vec![0; plies * net.l1 * 2],
            deltas: vec![NO_CHANGE; plies],
            ready: vec![false; plies],
            top: 0,
        }
    }

    /// Start a new search at `pos`.
    pub fn reset(&mut self, net: &Network, pos: &Position) {
        self.top = 0;
        net.refresh(pos, &mut self.values[..self.width * 2]);
        self.ready[0] = true;
    }

    /// Call before `Position::make`.
    #[inline(always)]
    pub fn push(&mut self, pos: &Position, from: Square, to: Square) {
        let piece = pos.piece_at(from).expect("a move needs a mover").0;
        let captured = pos.piece_at(to).map_or(EMPTY, |p| p.0);
        self.top += 1;
        self.deltas[self.top] = Delta {
            piece,
            from,
            to,
            captured,
        };
        self.ready[self.top] = false;
    }

    #[inline(always)]
    pub fn push_null(&mut self) {
        self.top += 1;
        self.deltas[self.top] = NO_CHANGE;
        self.ready[self.top] = false;
    }

    #[inline(always)]
    pub fn pop(&mut self) {
        self.top -= 1;
    }

    pub fn evaluate(&mut self, net: &Network, pos: &Position) -> i32 {
        let mut base = self.top;
        while !self.ready[base] {
            base -= 1;
        }
        let size = self.width * 2;
        for ply in base + 1..=self.top {
            let (before, after) = self.values.split_at_mut(ply * size);
            let before = &before[(ply - 1) * size..];
            let after = &mut after[..size];
            let d = self.deltas[ply];
            if d.piece == EMPTY {
                after.copy_from_slice(before);
            } else {
                net.update(before, after, d);
            }
            self.ready[ply] = true;
        }
        net.score(&self.values[self.top * size..(self.top + 1) * size], pos)
    }
}

/// Which side a view index belongs to; kept beside [`feature`] for the trainer.
pub fn view_of(color: Color) -> usize {
    color.index()
}

/// Serialize a network. Used by the trainer; here so writer and reader stay in
/// one file.
#[allow(clippy::too_many_arguments)]
pub fn write_network(l1: usize, ft: &[i16], ft_bias: &[i16], heads: &[Vec<f32>]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(MAGIC);
    for v in [l1, L2, L3, BUCKETS] {
        out.extend_from_slice(&(v as u32).to_le_bytes());
    }
    for v in ft.iter().chain(ft_bias) {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for head in heads {
        for v in head {
            out.extend_from_slice(&v.to_le_bytes());
        }
    }
    out
}

/// Numbers in one serialized output head: w1, b1, w2, b2, w3, b3.
pub const fn head_len(l1: usize) -> usize {
    l1 * L2 + L2 + L2 * L3 + L3 + L3 + 1
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use jungle_core::generate;

    pub(crate) fn random_network(l1: usize, seed: u64) -> Network {
        let mut s = seed;
        let mut next = move || {
            s ^= s >> 12;
            s ^= s << 25;
            s ^= s >> 27;
            (s.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 40) as f32 / 16_777_216.0 - 0.5
        };
        let ft: Vec<i16> = (0..INPUTS * l1).map(|_| (next() * 120.0) as i16).collect();
        let bias: Vec<i16> = (0..l1).map(|_| (next() * 200.0) as i16 + 60).collect();
        let heads: Vec<Vec<f32>> = (0..BUCKETS)
            .map(|_| (0..head_len(l1)).map(|_| next() * 0.6).collect())
            .collect();
        Network::from_bytes(&write_network(l1, &ft, &bias, &heads)).unwrap()
    }

    #[test]
    fn incremental_updates_equal_a_fresh_evaluation() {
        let net = random_network(64, 77);
        let mut rng = 0x1357_9BDF_2468_ACE1u64;
        for _ in 0..30 {
            let mut pos = Position::startpos();
            let mut stack = AccumulatorStack::new(&net, 200);
            stack.reset(&net, &pos);
            for _ in 0..150 {
                let moves = generate(&pos);
                if moves.is_empty() || pos.result().is_some() {
                    break;
                }
                rng ^= rng >> 12;
                rng ^= rng << 25;
                rng ^= rng >> 27;
                let m =
                    moves[(rng.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 33) as usize % moves.len()];
                stack.push(&pos, m.from(), m.to());
                pos.make(m);
                // Skip some evaluations so lazy catch-up is exercised too.
                if rng & 3 == 0 {
                    assert_eq!(stack.evaluate(&net, &pos), net.evaluate(&pos));
                }
            }
        }
    }

    #[test]
    fn the_two_sides_see_mirrored_boards() {
        // The same position with colours swapped and rows flipped must score the
        // same for the side to move: that is what sharing one network means.
        let net = random_network(64, 5);
        let mut pos = Position::startpos();
        let mut rng = 99u64;
        for _ in 0..60 {
            let moves = generate(&pos);
            if moves.is_empty() || pos.result().is_some() {
                break;
            }
            rng = rng
                .wrapping_mul(6364136223846793005)
                .wrapping_add(1442695040888963407);
            pos.make(moves[(rng >> 33) as usize % moves.len()]);
            let board = pos.to_board_string();
            let rows: Vec<&str> = (0..9).map(|r| &board[r * 7..r * 7 + 7]).collect();
            let swapped: String = rows
                .iter()
                .rev()
                .flat_map(|r| r.chars())
                .map(|c| {
                    if c.is_ascii_uppercase() {
                        c.to_ascii_lowercase()
                    } else {
                        c.to_ascii_uppercase()
                    }
                })
                .collect();
            let mut mirror = Position::from_board_string(&swapped).unwrap();
            mirror.set_side_to_move(pos.side_to_move().flip());
            assert_eq!(net.evaluate(&pos), net.evaluate(&mirror));
        }
    }

    #[test]
    fn buckets_cover_every_piece_count() {
        for n in 0..=16 {
            assert!(bucket_of(n) < BUCKETS);
        }
        assert_eq!((bucket_of(2), bucket_of(16)), (0, 3));
    }

    #[test]
    fn a_damaged_file_is_refused() {
        assert!(Network::from_bytes(b"nope").is_err());
        assert!(Network::from_bytes(b"JNN2\x40\0\0\0").is_err());
    }
}
