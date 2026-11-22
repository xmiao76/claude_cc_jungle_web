//! The Arena entrant's board, drawn in software.
//!
//! One call, one frame: 448 x 576 RGBA8 (7 x 9 squares of 64 px), top row first,
//! straight alpha, every pixel opaque. The picture is the standalone site's --
//! same tiles, same piece art, the site's 8% piece inset, 1 px grid, yellow
//! last-move tint, ease-out move, red capture flash and outlined captions -- so
//! a viewer recognises the same game on either. The art arrives pre-resampled
//! from `build.rs`; nothing here decodes, allocates per frame, or panics.
//!
//! Rendering is a pure function of `(snapshot, flipped, progress)`. It owns a
//! frame buffer and nothing else, so it cannot reach the move policy.

use jungle_game::adjudicate::{
    REASON_DEN, REASON_ELIMINATION, REASON_IMMOBILIZATION, REASON_INVALID_MOVE, REASON_NO_CAPTURE,
    REASON_TIMEOUT, REASON_TRAP,
};
use jungle_game::metadata::{GAME_VERSION, TITLE};
use jungle_game::wire::{PlyMove, Snapshot, WirePiece, BOARD_CELLS};
use jungle_game::{terrain, Phase, Side, Terrain};

mod assets {
    pub struct Glyph {
        pub ch: char,
        pub w: usize,
        pub h: usize,
        pub xmin: i32,
        pub ymin: i32,
        pub advance: i32,
        pub offset: usize,
    }

    pub struct Font {
        pub ascent: i32,
        pub descent: i32,
        pub bitmap: &'static [u8],
        pub glyphs: &'static [Glyph],
    }

    include!(concat!(env!("OUT_DIR"), "/assets.rs"));
}

use assets::{Font, FONT_BANNER, FONT_LABEL, PIECES, PIECE_PX, TILES, TILE_PX};

pub const COLS: usize = 7;
pub const ROWS: usize = 9;
pub const CELL: usize = TILE_PX;
pub const WIDTH: usize = COLS * CELL;
pub const HEIGHT: usize = ROWS * CELL;
/// 448 x 576 x 4 = 1,032,192, the exact length `display.present` must get.
pub const FRAME_BYTES: usize = WIDTH * HEIGHT * 4;

const PIECE_INSET: usize = (CELL - PIECE_PX) / 2;
const TEXT_FILL: Rgb = Rgb(0xf4, 0xf7, 0xee);
const TEXT_OUTLINE: Rgb = Rgb(15, 20, 12);
const GRID: Rgb = Rgb(20, 20, 20);
const LAST_MOVE: Rgb = Rgb(255, 255, 160);
const FLASH: Rgb = Rgb(220, 50, 50);
const RED: Rgb = Rgb(214, 66, 52);
const BLUE: Rgb = Rgb(58, 120, 220);
const BANNER: Rgb = Rgb(12, 16, 10);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Rgb(u8, u8, u8);

fn side_colour(side: Side) -> Rgb {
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

/// What the last move did, reconstructed from the history alone.
struct Animation {
    mv: PlyMove,
    mover: WirePiece,
    victim: Option<WirePiece>,
}

fn animation(snap: &Snapshot) -> Option<Animation> {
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

pub struct Renderer {
    buf: Vec<u8>,
}

impl Default for Renderer {
    fn default() -> Self {
        Renderer::new()
    }
}

impl Renderer {
    pub fn new() -> Renderer {
        Renderer {
            buf: vec![0; FRAME_BYTES],
        }
    }

    /// Draw `snap` from one seat's perspective. `progress` runs 0-1000 through
    /// the move that produced this revision; 1000 (or anything above) is the
    /// settled board, reconstructed from the snapshot alone.
    pub fn render(&mut self, snap: &Snapshot, flipped: bool, progress: u16) -> &[u8] {
        let valid = snap.board.len() == BOARD_CELLS;
        let anim = if valid && progress < 1000 {
            animation(snap)
        } else {
            None
        };
        let t = progress.min(1000) as f32 / 1000.0;

        self.draw_terrain(flipped);
        if let Some(m) = snap.last_move().filter(|m| m.in_bounds()) {
            for sq in [m.src, m.dst] {
                self.tint_cell(display_cell(sq as usize, flipped), LAST_MOVE, 0.28);
            }
        }

        if valid {
            for (sq, cell) in snap.board.iter().enumerate() {
                let Some(piece) = cell else { continue };
                if anim.as_ref().is_some_and(|a| a.mv.dst as usize == sq) {
                    continue;
                }
                let (x, y) = cell_origin(display_cell(sq, flipped));
                self.draw_piece(*piece, x, y, 1.0);
            }
        }

        if let Some(a) = &anim {
            let ease = 1.0 - (1.0 - t) * (1.0 - t);
            let (fx, fy) = cell_origin(display_cell(a.mv.src as usize, flipped));
            let (tx, ty) = cell_origin(display_cell(a.mv.dst as usize, flipped));
            if let Some(victim) = a.victim {
                self.draw_piece(victim, tx, ty, 1.0 - ease);
                self.tint_cell(
                    display_cell(a.mv.dst as usize, flipped),
                    FLASH,
                    0.55 * (1.0 - t),
                );
            }
            let x = fx + ((tx - fx) as f32 * ease).round() as i32;
            let y = fy + ((ty - fy) as f32 * ease).round() as i32;
            self.draw_piece(a.mover, x, y, 1.0);
        }

        if !valid {
            self.banner("INVALID", TEXT_FILL, "malformed snapshot", snap.rev);
        } else if snap.status == Phase::Playing {
            self.border(side_colour(snap.to_play), 3);
        } else if anim.is_none() {
            self.result_banner(snap);
        }
        &self.buf
    }

    // -- layers ------------------------------------------------------------

    fn draw_terrain(&mut self, flipped: bool) {
        for sq in 0..BOARD_CELLS {
            let tile = match terrain(sq) {
                Terrain::Land => TILES[0],
                Terrain::Water => TILES[1],
                Terrain::Trap(_) => TILES[2],
                Terrain::Den(_) => TILES[3],
            };
            let (x, y) = cell_origin(display_cell(sq, flipped));
            for row in 0..CELL {
                let src = &tile[row * CELL * 4..(row + 1) * CELL * 4];
                let start = ((y as usize + row) * WIDTH + x as usize) * 4;
                self.buf[start..start + CELL * 4].copy_from_slice(src);
            }
            // Tiles are opaque, but force it: the frame contract is alpha 255.
            for row in 0..CELL {
                let start = ((y as usize + row) * WIDTH + x as usize) * 4;
                for px in 0..CELL {
                    self.buf[start + px * 4 + 3] = 255;
                }
            }
            // The site's 1 px cell outline, rgba(20,20,20,0.35).
            for i in 0..CELL as i32 {
                for (px, py) in [
                    (x + i, y),
                    (x + i, y + CELL as i32 - 1),
                    (x, y + i),
                    (x + CELL as i32 - 1, y + i),
                ] {
                    self.blend(px, py, GRID, 0.35);
                }
            }
        }
    }

    fn draw_piece(&mut self, piece: WirePiece, x: i32, y: i32, alpha: f32) {
        if !(1..=8).contains(&piece.rank) || alpha <= 0.0 {
            return;
        }
        let side = match piece.owner {
            Side::Red => 0,
            Side::Blue => 1,
        };
        let sprite = PIECES[side][(piece.rank - 1) as usize];
        let (ox, oy) = (x + PIECE_INSET as i32, y + PIECE_INSET as i32);
        for row in 0..PIECE_PX {
            for col in 0..PIECE_PX {
                let i = (row * PIECE_PX + col) * 4;
                let a = sprite[i + 3] as f32 / 255.0 * alpha;
                if a > 0.0 {
                    let c = Rgb(sprite[i], sprite[i + 1], sprite[i + 2]);
                    self.blend(ox + col as i32, oy + row as i32, c, a);
                }
            }
        }
        // Caption, bottom-centred on the cell and moving with the piece.
        let name = piece.animal();
        let mut caption = [0u8; 8];
        let len = name.len().min(8);
        caption[..len].copy_from_slice(&name.as_bytes()[..len]);
        caption[0] = caption[0].to_ascii_uppercase();
        let caption = core::str::from_utf8(&caption[..len]).unwrap_or(name);
        let baseline = y + CELL as i32 - 1 + FONT_LABEL.descent;
        self.text(
            &FONT_LABEL,
            caption,
            x + CELL as i32 / 2,
            baseline,
            TEXT_FILL,
            alpha,
        );
    }

    fn result_banner(&mut self, snap: &Snapshot) {
        let (title, colour) = match (snap.status, snap.winner) {
            (Phase::Drawn, _) => ("DRAW", TEXT_FILL),
            (_, Some(Side::Red)) => ("RED WINS", RED),
            (_, Some(Side::Blue)) => ("BLUE WINS", BLUE),
            _ => ("GAME OVER", TEXT_FILL),
        };
        let reason = match snap.reason.as_str() {
            REASON_DEN => "reached the enemy den",
            REASON_ELIMINATION => "captured every enemy piece",
            REASON_IMMOBILIZATION => "the opponent has no legal move",
            REASON_NO_CAPTURE => "100 plies without a capture",
            REASON_TIMEOUT => "forfeit: the opponent ran out of time",
            REASON_TRAP => "forfeit: the opponent's engine trapped",
            REASON_INVALID_MOVE => "forfeit: the opponent chose an invalid move",
            other => other,
        };
        self.banner(title, colour, reason, snap.rev);
    }

    fn banner(&mut self, title: &str, colour: Rgb, reason: &str, rev: u32) {
        let (top, height) = (HEIGHT as i32 / 2 - 60, 120);
        for y in top..top + height {
            for x in 0..WIDTH as i32 {
                self.blend(x, y, BANNER, 0.82);
            }
        }
        for x in 0..WIDTH as i32 {
            self.blend(x, top, colour, 1.0);
            self.blend(x, top + height - 1, colour, 1.0);
        }
        let cx = WIDTH as i32 / 2;
        self.text(
            &FONT_BANNER,
            title,
            cx,
            top + 12 + FONT_BANNER.ascent,
            colour,
            1.0,
        );
        let mut line = [0u8; 64];
        let reason = ascii_into(reason, &mut line);
        self.text(&FONT_LABEL, reason, cx, top + 74, TEXT_FILL, 1.0);
        let mut footer = [0u8; 64];
        let footer = format_footer(&mut footer, rev);
        self.text(&FONT_LABEL, footer, cx, top + 96, Rgb(170, 178, 160), 1.0);
    }

    fn border(&mut self, colour: Rgb, width: i32) {
        for y in 0..HEIGHT as i32 {
            for x in 0..WIDTH as i32 {
                let edge = x < width
                    || y < width
                    || x >= WIDTH as i32 - width
                    || y >= HEIGHT as i32 - width;
                if edge {
                    self.blend(x, y, colour, 1.0);
                }
            }
        }
    }

    fn tint_cell(&mut self, cell: usize, colour: Rgb, alpha: f32) {
        let (x, y) = cell_origin(cell);
        for dy in 0..CELL as i32 {
            for dx in 0..CELL as i32 {
                self.blend(x + dx, y + dy, colour, alpha);
            }
        }
    }

    // -- primitives ----------------------------------------------------------

    /// Source-over onto the opaque frame. Out-of-frame pixels are ignored.
    #[inline]
    fn blend(&mut self, x: i32, y: i32, c: Rgb, alpha: f32) {
        if x < 0 || y < 0 || x >= WIDTH as i32 || y >= HEIGHT as i32 || alpha <= 0.0 {
            return;
        }
        let a = alpha.min(1.0);
        let i = (y as usize * WIDTH + x as usize) * 4;
        let px = &mut self.buf[i..i + 4];
        for (k, v) in [c.0, c.1, c.2].into_iter().enumerate() {
            px[k] = (v as f32 * a + px[k] as f32 * (1.0 - a)).round() as u8;
        }
        px[3] = 255;
    }

    /// Centred, outlined text: a dilated coverage mask in the outline colour
    /// (the site strokes its captions at ~1.5 px), then the glyphs on top.
    fn text(&mut self, font: &Font, s: &str, cx: i32, baseline: i32, fill: Rgb, alpha: f32) {
        let width: i32 = s
            .chars()
            .map(|c| glyph(font, c).map_or(0, |g| g.advance))
            .sum();
        let x0 = cx - width / 2;
        for pass in 0..2 {
            let mut pen = x0;
            for ch in s.chars() {
                let Some(g) = glyph(font, ch) else { continue };
                let gx = pen + g.xmin;
                let gy = baseline - g.ymin - g.h as i32;
                for row in 0..g.h {
                    for col in 0..g.w {
                        let cov = font.bitmap[g.offset + row * g.w + col] as f32 / 255.0;
                        if cov <= 0.0 {
                            continue;
                        }
                        let (px, py) = (gx + col as i32, gy + row as i32);
                        if pass == 0 {
                            for (dx, dy, w) in OUTLINE_KERNEL {
                                self.blend(
                                    px + dx,
                                    py + dy,
                                    TEXT_OUTLINE,
                                    cov * w * 0.85 * alpha * 0.45,
                                );
                            }
                        } else {
                            self.blend(px, py, fill, cov * alpha);
                        }
                    }
                }
                pen += g.advance;
            }
        }
    }

    /// Read-only access to the last frame.
    pub fn frame(&self) -> &[u8] {
        &self.buf
    }
}

/// A soft round dilation: the 8 neighbours at full weight, the 4 two-away
/// orthogonals at half. Accumulated alpha, so it reads as a ~1.5 px stroke.
const OUTLINE_KERNEL: [(i32, i32, f32); 12] = [
    (-1, -1, 1.0),
    (0, -1, 1.0),
    (1, -1, 1.0),
    (-1, 0, 1.0),
    (1, 0, 1.0),
    (-1, 1, 1.0),
    (0, 1, 1.0),
    (1, 1, 1.0),
    (-2, 0, 0.5),
    (2, 0, 0.5),
    (0, -2, 0.5),
    (0, 2, 0.5),
];

fn glyph(font: &Font, ch: char) -> Option<&'static assets::Glyph> {
    font.glyphs.iter().find(|g| g.ch == ch)
}

/// Printable ASCII (and the middle dot) only, truncated to the buffer: reason
/// strings come from the host and are drawn, never trusted.
fn ascii_into<'a>(s: &str, buf: &'a mut [u8; 64]) -> &'a str {
    let mut n = 0;
    for ch in s.chars() {
        if n >= buf.len() {
            break;
        }
        if (' '..='~').contains(&ch) {
            buf[n] = ch as u8;
            n += 1;
        }
    }
    core::str::from_utf8(&buf[..n]).unwrap_or("")
}

/// "Claude Jungle 3.0.0 - rev N", without allocating.
fn format_footer(buf: &mut [u8; 64], rev: u32) -> &str {
    let mut n = 0;
    let mut push = |bytes: &[u8], n: &mut usize| {
        for &b in bytes {
            if *n < buf.len() {
                buf[*n] = b;
                *n += 1;
            }
        }
    };
    push(TITLE.as_bytes(), &mut n);
    push(b" ", &mut n);
    push(GAME_VERSION.as_bytes(), &mut n);
    push(b" - rev ", &mut n);
    let mut digits = [0u8; 10];
    let mut d = 0;
    let mut v = rev;
    loop {
        digits[d] = b'0' + (v % 10) as u8;
        d += 1;
        v /= 10;
        if v == 0 {
            break;
        }
    }
    digits[..d].reverse();
    push(&digits[..d], &mut n);
    core::str::from_utf8(&buf[..n]).unwrap_or("")
}

#[cfg(test)]
mod tests;
