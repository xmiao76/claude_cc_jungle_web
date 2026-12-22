//! The frame buffer and the few shapes the board needs, antialiased.
//!
//! Pixels are RGBA8, straight alpha, and every write leaves alpha at 255.
//! Anything outside the frame is ignored, so no caller has to clip.

use crate::text::{glyph, text_width, Font};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) struct Rgb(pub u8, pub u8, pub u8);

/// A picture to draw: straight-alpha RGBA, `w` pixels a row.
#[derive(Clone, Copy)]
pub(crate) struct Sprite<'a> {
    pub pixels: &'a [u8],
    pub w: usize,
    pub h: usize,
}

pub(crate) struct Canvas {
    pub buf: Vec<u8>,
    w: usize,
    h: usize,
}

/// Coverage of a pixel whose centre is `d` inside an edge (negative: outside).
fn coverage(d: f32) -> f32 {
    (d + 0.5).clamp(0.0, 1.0)
}

impl Canvas {
    pub fn new(w: usize, h: usize) -> Canvas {
        Canvas {
            buf: vec![0; w * h * 4],
            w,
            h,
        }
    }

    /// Source-over onto the opaque frame.
    #[inline]
    pub fn blend(&mut self, x: i32, y: i32, c: Rgb, alpha: f32) {
        if x < 0 || y < 0 || x >= self.w as i32 || y >= self.h as i32 || alpha <= 0.0 {
            return;
        }
        let a = alpha.min(1.0);
        let i = (y as usize * self.w + x as usize) * 4;
        let px = &mut self.buf[i..i + 4];
        for (k, v) in [c.0, c.1, c.2].into_iter().enumerate() {
            px[k] = (v as f32 * a + px[k] as f32 * (1.0 - a)).round() as u8;
        }
        px[3] = 255;
    }

    /// Draw `sprite` with its top-left corner at (x, y).
    pub fn blit(&mut self, sprite: Sprite, x: i32, y: i32, alpha: f32) {
        for row in 0..sprite.h {
            for col in 0..sprite.w {
                let i = (row * sprite.w + col) * 4;
                let p = &sprite.pixels[i..i + 4];
                let a = p[3] as f32 / 255.0 * alpha;
                self.blend(x + col as i32, y + row as i32, Rgb(p[0], p[1], p[2]), a);
            }
        }
    }

    /// Draw `sprite` centred on (cx, cy) at `scale`, sampled bilinearly in
    /// premultiplied alpha so its edge keeps its colour.
    pub fn blit_scaled(&mut self, sprite: Sprite, cx: f32, cy: f32, scale: f32) {
        let (half_w, half_h) = (sprite.w as f32 * scale / 2.0, sprite.h as f32 * scale / 2.0);
        let (x0, x1) = ((cx - half_w).floor() as i32, (cx + half_w).ceil() as i32);
        let (y0, y1) = ((cy - half_h).floor() as i32, (cy + half_h).ceil() as i32);
        for y in y0..y1 {
            for x in x0..x1 {
                let u = (x as f32 + 0.5 - cx + half_w) / scale - 0.5;
                let v = (y as f32 + 0.5 - cy + half_h) / scale - 0.5;
                let (colour, alpha) = sample(sprite, u, v);
                self.blend(x, y, colour, alpha);
            }
        }
    }

    /// Fill the pixels of a box by a signed distance: positive inside.
    fn fill_by(
        &mut self,
        bounds: [f32; 4],
        colour: Rgb,
        alpha: f32,
        depth: impl Fn(f32, f32) -> f32,
    ) {
        let [x0, y0, x1, y1] = bounds;
        for y in y0.floor() as i32 - 1..=y1.ceil() as i32 {
            for x in x0.floor() as i32 - 1..=x1.ceil() as i32 {
                let cov = coverage(depth(x as f32 + 0.5, y as f32 + 0.5));
                if cov > 0.0 {
                    self.blend(x, y, colour, cov * alpha);
                }
            }
        }
    }

    /// A square of `size` with rounded corners: filled, or only its outline of
    /// `stroke` pixels when that is given.
    pub fn round_square(
        &mut self,
        (x, y): (f32, f32),
        size: f32,
        radius: f32,
        stroke: Option<f32>,
        colour: Rgb,
        alpha: f32,
    ) {
        let half = size / 2.0;
        let (cx, cy) = (x + half, y + half);
        let grow = stroke.unwrap_or(0.0) / 2.0;
        let bounds = [x - grow, y - grow, x + size + grow, y + size + grow];
        self.fill_by(bounds, colour, alpha, |px, py| {
            let qx = (px - cx).abs() - (half - radius);
            let qy = (py - cy).abs() - (half - radius);
            let corner = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt();
            let outside = corner + qx.max(qy).min(0.0) - radius;
            match stroke {
                Some(s) => s / 2.0 - outside.abs(),
                None => -outside,
            }
        });
    }

    /// A disc of radius `r`, or a ring of `stroke` pixels at that radius.
    pub fn disc(
        &mut self,
        (cx, cy): (f32, f32),
        r: f32,
        stroke: Option<f32>,
        colour: Rgb,
        alpha: f32,
    ) {
        let reach = r + stroke.unwrap_or(0.0) / 2.0;
        let bounds = [cx - reach, cy - reach, cx + reach, cy + reach];
        self.fill_by(bounds, colour, alpha, |px, py| {
            let d = ((px - cx).powi(2) + (py - cy).powi(2)).sqrt();
            match stroke {
                Some(s) => s / 2.0 - (d - r).abs(),
                None => r - d,
            }
        });
    }

    /// A convex polygon, corners in clockwise order on screen.
    pub fn polygon(&mut self, corners: &[(f32, f32)], colour: Rgb, alpha: f32) {
        let fold = |f: fn(f32, f32) -> f32, start: f32, pick: fn(&(f32, f32)) -> f32| {
            corners.iter().map(pick).fold(start, f)
        };
        let bounds = [
            fold(f32::min, f32::MAX, |p| p.0),
            fold(f32::min, f32::MAX, |p| p.1),
            fold(f32::max, f32::MIN, |p| p.0),
            fold(f32::max, f32::MIN, |p| p.1),
        ];
        self.fill_by(bounds, colour, alpha, |px, py| {
            let mut depth = f32::MAX;
            for (i, &(ax, ay)) in corners.iter().enumerate() {
                let (bx, by) = corners[(i + 1) % corners.len()];
                let (ex, ey) = (bx - ax, by - ay);
                let len = (ex * ex + ey * ey).sqrt().max(1e-3);
                depth = depth.min((ex * (py - ay) - ey * (px - ax)) / len);
            }
            depth
        });
    }

    /// Text centred on `cx`.
    pub fn text(&mut self, font: &Font, s: &str, cx: i32, baseline: i32, fill: Rgb, alpha: f32) {
        let mut pen = cx - text_width(font, s) / 2;
        for ch in s.chars() {
            let Some(g) = glyph(font, ch) else { continue };
            let (gx, gy) = (pen + g.xmin, baseline - g.ymin - g.h as i32);
            for row in 0..g.h {
                for col in 0..g.w {
                    let cov = font.bitmap[g.offset + row * g.w + col] as f32 / 255.0;
                    self.blend(gx + col as i32, gy + row as i32, fill, cov * alpha);
                }
            }
            pen += g.advance;
        }
    }
}

/// Bilinear sample at (u, v) in pixel units; transparent outside the sprite.
fn sample(s: Sprite, u: f32, v: f32) -> (Rgb, f32) {
    let (fu, fv) = (u.floor(), v.floor());
    let (tu, tv) = (u - fu, v - fv);
    let mut acc = [0f32; 4];
    for (dx, dy, weight) in [
        (0, 0, (1.0 - tu) * (1.0 - tv)),
        (1, 0, tu * (1.0 - tv)),
        (0, 1, (1.0 - tu) * tv),
        (1, 1, tu * tv),
    ] {
        let (x, y) = (fu as i32 + dx, fv as i32 + dy);
        if x < 0 || y < 0 || x >= s.w as i32 || y >= s.h as i32 {
            continue;
        }
        let i = (y as usize * s.w + x as usize) * 4;
        let a = s.pixels[i + 3] as f32 / 255.0 * weight;
        for (sum, &channel) in acc.iter_mut().zip(&s.pixels[i..i + 3]) {
            *sum += channel as f32 * a;
        }
        acc[3] += a;
    }
    if acc[3] <= 0.0 {
        return (Rgb(0, 0, 0), 0.0);
    }
    let c = |k: usize| (acc[k] / acc[3]).round() as u8;
    (Rgb(c(0), c(1), c(2)), acc[3])
}
