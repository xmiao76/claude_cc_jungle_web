//! Paper effects around a move: scraps of a captured token, rings on the water,
//! grass thrown up by a landing, confetti for a winner. Each is a pure function
//! of time and a seed, so a frame is the same every time it is drawn.

use jungle_game::Side;

use crate::canvas::{Canvas, Rgb};

const PAPER_RED: [Rgb; 4] = [
    Rgb(0xd8, 0x37, 0x2a),
    Rgb(0xf0, 0x60, 0x4a),
    Rgb(0xa0, 0x1f, 0x1b),
    Rgb(0xff, 0xe0, 0xc2),
];
const PAPER_BLUE: [Rgb; 4] = [
    Rgb(0x25, 0x60, 0xc4),
    Rgb(0x4f, 0x8f, 0xe6),
    Rgb(0x15, 0x3f, 0x8f),
    Rgb(0xd3, 0xe7, 0xf6),
];
const LEAVES: [Rgb; 4] = [
    Rgb(0x2f, 0x8a, 0x52),
    Rgb(0x58, 0xa9, 0x50),
    Rgb(0x9c, 0xc6, 0x53),
    Rgb(0xff, 0xcf, 0x6b),
];
const FOAM: Rgb = Rgb(0xc9, 0xee, 0xe9);
const GRASS: Rgb = Rgb(0xe3, 0xf0, 0xb0);

/// A small deterministic stream of numbers in [0, 1).
struct Scatter(u32);

impl Scatter {
    fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_add(0x6d2b_79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) >> 8) as f32 / 16_777_216.0
    }

    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + self.next() * (hi - lo)
    }
}

/// One scrap: a crooked four-sided cut, turned by `turn`.
fn scrap(canvas: &mut Canvas, (x, y): (f32, f32), size: f32, turn: f32, colour: Rgb, alpha: f32) {
    let (sin, cos) = turn.sin_cos();
    let corners =
        [(-0.5, -0.36), (0.5, -0.3), (0.34, 0.36), (-0.42, 0.3)].map(|(u, v): (f32, f32)| {
            (
                x + size * (u * cos - v * sin),
                y + size * (u * sin + v * cos),
            )
        });
    canvas.polygon(&corners, colour, alpha);
}

/// A captured token of `side` flies apart. `t` runs 0-1.
pub(crate) fn scraps(canvas: &mut Canvas, (x, y): (f32, f32), side: Side, seed: u32, t: f32) {
    let paper = match side {
        Side::Red => PAPER_RED,
        Side::Blue => PAPER_BLUE,
    };
    let mut rng = Scatter(seed);
    let out = 1.0 - (1.0 - t).powi(3);
    for i in 0..22 {
        let angle = rng.range(0.0, core::f32::consts::TAU);
        let reach = rng.range(32.0, 92.0) * out;
        let size = rng.range(5.0, 11.0);
        let turn = angle + rng.range(-7.0, 7.0) * t;
        let at = (
            x + angle.cos() * reach,
            y + angle.sin() * reach * 0.8 + t * t * 48.0,
        );
        scrap(
            canvas,
            at,
            size,
            turn,
            paper[i % 4],
            ((1.0 - t) * 2.4).min(1.0),
        );
    }
}

/// Rings spreading from a swimmer.
pub(crate) fn splash(canvas: &mut Canvas, centre: (f32, f32), t: f32) {
    for lag in [0.0, 0.25] {
        let k = (t - lag) / (1.0 - lag);
        if k > 0.0 {
            let width = 2.9 * (1.0 - k * 0.6);
            canvas.disc(centre, 25.0 + 19.0 * k, Some(width), FOAM, (1.0 - k) * 0.9);
        }
    }
}

/// Blades of grass around the square a leap lands on.
pub(crate) fn landing(canvas: &mut Canvas, (x, y): (f32, f32), seed: u32, t: f32) {
    let mut rng = Scatter(seed ^ 0x5bd1_e995);
    for i in 0..12 {
        let angle = core::f32::consts::TAU * (i as f32 + rng.next()) / 12.0;
        let (sin, cos) = angle.sin_cos();
        let r = rng.range(32.0, 45.0) * (0.8 + 0.35 * t);
        let len = 8.0 * (1.0 - t) + 2.0;
        let at = |along: f32, across: f32| {
            (
                x + cos * (r + along) - sin * across,
                y + sin * (r + along) + cos * across,
            )
        };
        let corners = [at(0.0, -1.6), at(len, -0.6), at(len, 0.6), at(0.0, 1.6)];
        canvas.polygon(&corners, GRASS, 1.0 - t);
    }
}

/// Paper scattered over the finished board, kept to the banner's rows and
/// their margins so every back rank stays readable.
pub(crate) fn confetti(canvas: &mut Canvas, winner: Option<Side>, seed: u32, rows: (f32, f32)) {
    let paper = match winner {
        Some(Side::Red) => PAPER_RED,
        Some(Side::Blue) => PAPER_BLUE,
        None => LEAVES,
    };
    let mut rng = Scatter(seed ^ 0x9e37_79b9);
    for i in 0..46 {
        let at = (rng.range(4.0, 444.0), rng.range(rows.0, rows.1));
        let colour = if i % 5 == 4 { LEAVES[3] } else { paper[i % 4] };
        scrap(
            canvas,
            at,
            rng.range(6.0, 11.0),
            rng.range(0.0, 6.3),
            colour,
            0.95,
        );
    }
}
