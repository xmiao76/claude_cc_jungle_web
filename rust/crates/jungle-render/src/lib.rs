//! The Arena entrant's board, drawn in software.
//!
//! One call, one frame: 448 x 576 RGBA8 (7 x 9 squares of 64 px), top row first,
//! straight alpha, every pixel opaque. The picture is the standalone site's:
//! the same art from the same vector sources (`npm run build:art`), the same
//! marks, captions, leaps and paper scraps, so a viewer recognises the same
//! game on either. `public/js/board-renderer.js` is the other half: change the
//! two together. The pictures are unpacked once, in [`Renderer::new`], and drawn
//! into one frame buffer; drawing cannot panic.
//!
//! Rendering is a pure function of `(snapshot, flipped, progress)`. The renderer
//! owns a frame buffer and the captioned tokens and nothing else, so it cannot
//! reach the move policy.

use jungle_game::adjudicate::{
    REASON_DEN, REASON_ELIMINATION, REASON_IMMOBILIZATION, REASON_INVALID_MOVE, REASON_NO_CAPTURE,
    REASON_REPETITION, REASON_TIMEOUT, REASON_TRAP,
};
use jungle_game::wire::{PlyMove, Snapshot, WirePiece, BOARD_CELLS};
use jungle_game::{terrain, Phase, Side, Terrain};

mod art;
mod canvas;
mod effects;
mod text;

mod assets {
    use crate::text::{Font, Glyph};

    include!(concat!(env!("OUT_DIR"), "/assets.rs"));
}

use art::Art;
use assets::{BANNER_H, CELL, FONT_LABEL, FONT_REASON, FONT_TITLE};
use canvas::{Canvas, Rgb};
use text::{capitalized, footer, sanitized};

pub const COLS: usize = 7;
pub const ROWS: usize = 9;
pub const WIDTH: usize = COLS * CELL;
pub const HEIGHT: usize = ROWS * CELL;
/// 448 x 576 x 4 = 1,032,192, the exact length `display.present` must get.
pub const FRAME_BYTES: usize = WIDTH * HEIGHT * 4;

const CELL_F: f32 = CELL as f32;
/// The baseline of a token's caption, on its plaque.
const CAPTION_BASELINE: i32 = 59;

const PAPER: Rgb = Rgb(0xff, 0xf8, 0xe8);
const SUN: Rgb = Rgb(0xff, 0xcf, 0x6b);
const SUN_WASH: Rgb = Rgb(0xff, 0xe2, 0x78);
const NIGHT: Rgb = Rgb(0x06, 0x23, 0x1d);
const SHADOW: Rgb = Rgb(4, 18, 15);
const WATER: Rgb = Rgb(0x45, 0xaa, 0xc0);
const FOAM: Rgb = Rgb(0xc9, 0xee, 0xe9);
const RED: Rgb = Rgb(0xd8, 0x37, 0x2a);
const BLUE: Rgb = Rgb(0x25, 0x60, 0xc4);

/// The share of a move after which a captured token gives way.
const IMPACT: f32 = 0.72;

const fn colour(side: Side) -> Rgb {
    match side {
        Side::Red => RED,
        Side::Blue => BLUE,
    }
}

/// The display cell of a board square: flipping rotates the view half a turn.
pub fn display_cell(square: usize, flipped: bool) -> usize {
    if flipped {
        BOARD_CELLS - 1 - square
    } else {
        square
    }
}

/// Top-left pixel of a display cell.
fn cell_origin(cell: usize) -> (i32, i32) {
    (((cell % COLS) * CELL) as i32, ((cell / COLS) * CELL) as i32)
}

fn cell_centre(cell: usize) -> (f32, f32) {
    let (x, y) = cell_origin(cell);
    (x as f32 + CELL_F / 2.0, y as f32 + CELL_F / 2.0)
}

/// What the last move did, reconstructed from the history alone.
struct Animation {
    mv: PlyMove,
    mover: WirePiece,
    victim: Option<WirePiece>,
}

impl Animation {
    fn of(snap: &Snapshot) -> Option<Animation> {
        let mv = snap.last_move()?;
        let before = snap.replay(snap.history.len() - 1)?;
        let mover = WirePiece::from_engine(before.piece_at(mv.src)?);
        let victim = before.piece_at(mv.dst).map(WirePiece::from_engine);
        // Only animate what the official board actually shows.
        if snap.board.get(mv.dst as usize).copied().flatten() != Some(mover) {
            return None;
        }
        Some(Animation { mv, mover, victim })
    }

    fn is_leap(&self) -> bool {
        let step = self.mv.src.abs_diff(self.mv.dst) as usize;
        step != 1 && step != COLS
    }
}

pub struct Renderer {
    canvas: Canvas,
    /// The pictures, the tokens among them already captioned.
    art: Art,
}

impl Default for Renderer {
    fn default() -> Self {
        Renderer::new()
    }
}

impl Renderer {
    pub fn new() -> Renderer {
        Renderer {
            canvas: Canvas::new(WIDTH, HEIGHT),
            art: captioned(Art::unpack()),
        }
    }

    /// Draw `snap` from one seat's perspective. `progress` runs 0-1000 through
    /// the move that produced this revision; 1000 (or anything above) is the
    /// settled board, reconstructed from the snapshot alone.
    pub fn render(&mut self, snap: &Snapshot, flipped: bool, progress: u16) -> &[u8] {
        let valid = snap.board.len() == BOARD_CELLS;
        let anim = if valid && progress < 1000 {
            Animation::of(snap)
        } else {
            None
        };

        self.draw_ground(flipped);
        if let Some(m) = snap.last_move().filter(|m| m.in_bounds()) {
            self.mark_last_move(display_cell(m.src as usize, flipped), false);
            self.mark_last_move(display_cell(m.dst as usize, flipped), true);
        }
        if valid {
            self.draw_pieces(snap, flipped, anim.as_ref().map(|a| a.mv.dst as usize));
        }
        if let Some(a) = &anim {
            self.draw_move(a, snap.rev, flipped, progress as f32 / 1000.0);
        }

        if !valid {
            self.banner(None, "INVALID", "malformed snapshot", snap.rev);
        } else if snap.status == Phase::Playing {
            self.mark_turn(snap.to_play);
        } else if anim.is_none() {
            self.result_banner(snap);
        }
        &self.canvas.buf
    }

    /// Read-only access to the last frame.
    pub fn frame(&self) -> &[u8] {
        &self.canvas.buf
    }

    // -- layers ------------------------------------------------------------

    /// The field, then the dens and traps, which change ends with the view.
    fn draw_ground(&mut self, flipped: bool) {
        self.canvas.buf.copy_from_slice(self.art.field());
        for sq in 0..BOARD_CELLS {
            let square = match terrain(sq) {
                Terrain::Trap(side) => self.art.trap(side),
                Terrain::Den(side) => self.art.den(side),
                Terrain::Land | Terrain::Water => continue,
            };
            let (x, y) = cell_origin(display_cell(sq, flipped));
            self.canvas.blit(square, x, y, 1.0);
        }
    }

    fn mark_last_move(&mut self, cell: usize, reached: bool) {
        let (x, y) = cell_origin(cell);
        let inset = CELL_F * 0.045;
        let at = (x as f32 + inset, y as f32 + inset);
        let (size, radius) = (CELL_F - inset * 2.0, CELL_F * 0.09);
        let (wash, line) = if reached { (0.42, 1.0) } else { (0.3, 0.75) };
        self.canvas
            .round_square(at, size, radius, None, SUN_WASH, wash);
        self.canvas
            .round_square(at, size, radius, Some(CELL_F * 0.045), SUN, line);
    }

    fn draw_pieces(&mut self, snap: &Snapshot, flipped: bool, moving_to: Option<usize>) {
        for (sq, cell) in snap.board.iter().enumerate() {
            let Some(piece) = cell else { continue };
            if moving_to == Some(sq) {
                continue;
            }
            let cell = display_cell(sq, flipped);
            if terrain(sq) == Terrain::Water {
                self.draw_wake(cell_centre(cell));
            }
            let (x, y) = cell_origin(cell);
            if let Some(token) = self.art.token(piece.owner, piece.rank) {
                self.canvas.blit(token, x, y, 1.0);
            }
        }
    }

    /// The ring of water round a swimming rat.
    fn draw_wake(&mut self, centre: (f32, f32)) {
        self.canvas.disc(centre, CELL_F * 0.48, None, WATER, 0.55);
        self.canvas
            .disc(centre, CELL_F * 0.48, Some(1.6), FOAM, 0.9);
    }

    /// The moving token, what it captures, and what it throws up.
    fn draw_move(&mut self, a: &Animation, rev: u32, flipped: bool, t: f32) {
        let (sx, sy) = cell_centre(display_cell(a.mv.src as usize, flipped));
        let target = cell_centre(display_cell(a.mv.dst as usize, flipped));
        if let Some(victim) = a.victim.filter(|_| t < IMPACT) {
            if let Some(token) = self.art.token(victim.owner, victim.rank) {
                self.canvas.blit_scaled(token, target.0, target.1, 1.0);
            }
        }
        let ease = if t < 0.5 {
            2.0 * t * t
        } else {
            1.0 - 2.0 * (1.0 - t) * (1.0 - t)
        };
        let at = (sx + (target.0 - sx) * ease, sy + (target.1 - sy) * ease);
        let height = if a.is_leap() { 2.1 } else { 0.55 };
        self.draw_lifted(a.mover, at, (core::f32::consts::PI * t).sin() * height);

        let after = (t - IMPACT) / (1.0 - IMPACT);
        if after <= 0.0 {
            return;
        }
        if let Some(victim) = a.victim {
            effects::scraps(&mut self.canvas, target, victim.owner, rev, after);
        }
        if terrain(a.mv.dst as usize) == Terrain::Water {
            effects::splash(&mut self.canvas, target, after);
        }
        if a.is_leap() {
            effects::landing(&mut self.canvas, target, rev, after);
        }
    }

    /// A token raised towards the viewer: larger, higher, its shadow behind it.
    fn draw_lifted(&mut self, piece: WirePiece, (x, y): (f32, f32), lift: f32) {
        let Some(token) = self.art.token(piece.owner, piece.rank) else {
            return;
        };
        if lift > 0.01 {
            let drop = CELL_F * 0.07 * lift;
            let centre = (x + drop, y + CELL_F * 0.02 + drop * 2.0);
            let alpha = 0.32 / (1.0 + lift * 0.4);
            self.canvas
                .disc(centre, CELL_F * 0.435, None, SHADOW, alpha);
        }
        self.canvas
            .blit_scaled(token, x, y - CELL_F * 0.05 * lift, 1.0 + 0.085 * lift);
    }

    /// A frame in the colour of the side to move, thin enough to clear the
    /// captions on the outer rows.
    fn mark_turn(&mut self, side: Side) {
        let (w, h) = (WIDTH as i32, HEIGHT as i32);
        for y in 0..h {
            for x in 0..w {
                match x.min(y).min(w - 1 - x).min(h - 1 - y) {
                    0 | 1 => self.canvas.blend(x, y, colour(side), 1.0),
                    2 => self.canvas.blend(x, y, PAPER, 0.55),
                    _ => {}
                }
            }
        }
    }

    // -- the result ----------------------------------------------------------

    fn result_banner(&mut self, snap: &Snapshot) {
        let title = match (snap.status, snap.winner) {
            (Phase::Drawn, _) => "DRAW",
            (_, Some(Side::Red)) => "RED WINS",
            (_, Some(Side::Blue)) => "BLUE WINS",
            _ => "GAME OVER",
        };
        let reason = match snap.reason.as_str() {
            REASON_DEN => "reached the enemy den",
            REASON_ELIMINATION => "captured every enemy piece",
            REASON_IMMOBILIZATION => "the opponent has no legal move",
            REASON_REPETITION => "the same position, three times",
            REASON_NO_CAPTURE => "100 plies without a capture",
            REASON_TIMEOUT => "the opponent ran out of time",
            REASON_TRAP => "the opponent's engine trapped",
            REASON_INVALID_MOVE => "the opponent chose an invalid move",
            other => other,
        };
        let winner = snap.winner.filter(|_| snap.status != Phase::Drawn);
        self.banner(winner, title, reason, snap.rev);
    }

    /// A paper sign across the middle rows. The board behind it darkens towards
    /// the sign, and both sides' back ranks stay as they were.
    fn banner(&mut self, winner: Option<Side>, title: &str, reason: &str, rev: u32) {
        let top = (HEIGHT - BANNER_H) as i32 / 2;
        let bottom = top + BANNER_H as i32;
        let fade = (top - 2 * CELL as i32) as f32;
        for y in 2 * CELL as i32..HEIGHT as i32 - 2 * CELL as i32 {
            let outside = (top - y).max(y - bottom).max(0) as f32;
            for x in 0..WIDTH as i32 {
                self.canvas
                    .blend(x, y, NIGHT, 0.62 * (1.0 - outside / fade));
            }
        }
        let rows = (top as f32 - 44.0, bottom as f32 + 44.0);
        effects::confetti(&mut self.canvas, winner, rev, rows);
        self.canvas.blit(self.art.banner(winner), 0, top, 1.0);

        let cx = WIDTH as i32 / 2;
        let reason = sanitized(reason);
        let footer = footer(rev);
        let ink = Rgb(0xf0, 0xdc, 0xb4);
        self.canvas
            .text(&FONT_TITLE, title, cx, top + 102, SUN, 1.0);
        self.canvas
            .text(&FONT_REASON, reason.as_str(), cx, top + 124, PAPER, 1.0);
        self.canvas
            .text(&FONT_LABEL, footer.as_str(), cx, top + 142, ink, 0.85);
    }
}

/// Write each animal's name on its plaque. The plaque is opaque paper, so the
/// caption only recolours pixels and the token's outline is untouched.
fn captioned(mut art: Art) -> Art {
    for side in [Side::Red, Side::Blue] {
        for rank in 1..=8u8 {
            let Some(blank) = art.token(side, rank) else {
                continue;
            };
            let name = capitalized(WirePiece { owner: side, rank }.animal());
            let mut token = Canvas::new(CELL, CELL);
            token.buf.copy_from_slice(blank.pixels);
            token.text(
                &FONT_LABEL,
                name.as_str(),
                CELL as i32 / 2,
                CAPTION_BASELINE,
                PAPER,
                1.0,
            );
            art.set_token(side, rank, &token.buf);
        }
    }
    art
}

#[cfg(test)]
mod tests;
