//! Bake the site's art into raw pixels the renderer can blit directly.
//!
//! Inputs are the same files the standalone site draws (`public/assets`), so
//! the Arena board and the site board are the same pictures:
//!
//! * tiles (80x80 PNG) -> 64x64 RGBA, one per board square;
//! * pieces (80x80 PNG) -> 54x54 RGBA, the site's 8% inset at 64 px cells;
//! * Atkinson Hyperlegible Bold (OFL) -> glyph coverage maps at two sizes, for
//!   the animal captions and the result banner.
//!
//! Resampling is an exact area average in premultiplied alpha, so transparent
//! edges do not bleed dark fringes. Everything lands in `OUT_DIR` and is
//! included with `include_bytes!`; the component carries no decoder.

use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};

const TILE_PX: usize = 64;
const PIECE_PX: usize = 54;
const LABEL_PX: f32 = 11.0;
const BANNER_PX: f32 = 30.0;
const ANIMALS: [&str; 8] = [
    "rat", "cat", "dog", "wolf", "leopard", "tiger", "lion", "elephant",
];
const TILES: [&str; 4] = ["land", "river", "trap", "den"];

fn decode(path: &Path) -> (usize, usize, Vec<u8>) {
    println!("cargo:rerun-if-changed={}", path.display());
    let file = fs::File::open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut decoder = png::Decoder::new(file);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().unwrap();
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).unwrap();
    let (w, h) = (info.width as usize, info.height as usize);
    let rgba = match info.color_type {
        png::ColorType::Rgba => buf[..w * h * 4].to_vec(),
        png::ColorType::Rgb => buf[..w * h * 3]
            .chunks(3)
            .flat_map(|p| [p[0], p[1], p[2], 255])
            .collect(),
        png::ColorType::GrayscaleAlpha => buf[..w * h * 2]
            .chunks(2)
            .flat_map(|p| [p[0], p[0], p[0], p[1]])
            .collect(),
        png::ColorType::Grayscale => buf[..w * h].iter().flat_map(|&g| [g, g, g, 255]).collect(),
        other => panic!("{}: unsupported colour type {other:?}", path.display()),
    };
    (w, h, rgba)
}

/// Exact area-average resample in premultiplied alpha.
fn resample(w: usize, h: usize, src: &[u8], out_px: usize) -> Vec<u8> {
    let mut out = vec![0u8; out_px * out_px * 4];
    let sx = w as f64 / out_px as f64;
    let sy = h as f64 / out_px as f64;
    for oy in 0..out_px {
        for ox in 0..out_px {
            let (x0, x1) = (ox as f64 * sx, (ox + 1) as f64 * sx);
            let (y0, y1) = (oy as f64 * sy, (oy + 1) as f64 * sy);
            let mut acc = [0f64; 4];
            let mut area = 0f64;
            let mut y = y0.floor() as usize;
            while (y as f64) < y1 && y < h {
                let wy = (y1.min(y as f64 + 1.0) - y0.max(y as f64)).max(0.0);
                let mut x = x0.floor() as usize;
                while (x as f64) < x1 && x < w {
                    let wx = (x1.min(x as f64 + 1.0) - x0.max(x as f64)).max(0.0);
                    let wgt = wx * wy;
                    let i = (y * w + x) * 4;
                    let a = src[i + 3] as f64 / 255.0;
                    acc[0] += src[i] as f64 * a * wgt;
                    acc[1] += src[i + 1] as f64 * a * wgt;
                    acc[2] += src[i + 2] as f64 * a * wgt;
                    acc[3] += a * wgt;
                    area += wgt;
                    x += 1;
                }
                y += 1;
            }
            let o = (oy * out_px + ox) * 4;
            let alpha = acc[3] / area;
            if alpha > 0.0 {
                for c in 0..3 {
                    out[o + c] = (acc[c] / acc[3]).round().clamp(0.0, 255.0) as u8;
                }
            }
            out[o + 3] = (alpha * 255.0).round().clamp(0.0, 255.0) as u8;
        }
    }
    out
}

/// Rasterize printable ASCII plus the middle dot into one coverage blob, and
/// return Rust source declaring the glyph table.
fn font(out_dir: &Path, ttf: &[u8], name: &str, px: f32) -> String {
    let font = fontdue::Font::from_bytes(ttf, fontdue::FontSettings::default()).unwrap();
    let lines = font.horizontal_line_metrics(px).unwrap();
    let mut blob = Vec::new();
    let mut table = String::new();
    let chars: Vec<char> = (32u8..=126).map(char::from).chain(['\u{00b7}']).collect();
    for ch in chars {
        let (m, bitmap) = font.rasterize(ch, px);
        writeln!(
            table,
            "    Glyph {{ ch: {:?}, w: {}, h: {}, xmin: {}, ymin: {}, advance: {}, offset: {} }},",
            ch,
            m.width,
            m.height,
            m.xmin,
            m.ymin,
            m.advance_width.round() as i32,
            blob.len()
        )
        .unwrap();
        blob.extend_from_slice(&bitmap);
    }
    let file = format!("font_{name}.bin");
    fs::write(out_dir.join(&file), &blob).unwrap();
    format!(
        "pub static FONT_{upper}: Font = Font {{\n    ascent: {ascent},\n    descent: {descent},\n    \
         bitmap: include_bytes!(concat!(env!(\"OUT_DIR\"), \"/{file}\")),\n    glyphs: &[\n{table}    ],\n}};\n",
        upper = name.to_uppercase(),
        ascent = lines.ascent.round() as i32,
        descent = lines.descent.round() as i32,
    )
}

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let assets = manifest.join("../../../public/assets");
    let out_dir = PathBuf::from(std::env::var("OUT_DIR").unwrap());
    let mut src = String::from("// @generated by jungle-render/build.rs\n\n");

    for name in TILES {
        let (w, h, rgba) = decode(&assets.join(format!("tiles/{name}.png")));
        fs::write(
            out_dir.join(format!("tile_{name}.rgba")),
            resample(w, h, &rgba, TILE_PX),
        )
        .unwrap();
    }
    writeln!(src, "pub const TILE_PX: usize = {TILE_PX};").unwrap();
    writeln!(src, "pub const PIECE_PX: usize = {PIECE_PX};").unwrap();
    src.push_str("/// land, river, trap, den\npub static TILES: [&[u8]; 4] = [\n");
    for name in TILES {
        writeln!(
            src,
            "    include_bytes!(concat!(env!(\"OUT_DIR\"), \"/tile_{name}.rgba\")),"
        )
        .unwrap();
    }
    src.push_str("];\n\n/// [red, blue][rank - 1]\npub static PIECES: [[&[u8]; 8]; 2] = [\n");
    for side in ["red", "blue"] {
        src.push_str("    [\n");
        for animal in ANIMALS {
            let (w, h, rgba) = decode(&assets.join(format!("pieces/{animal}_{side}.png")));
            let file = format!("piece_{animal}_{side}.rgba");
            fs::write(out_dir.join(&file), resample(w, h, &rgba, PIECE_PX)).unwrap();
            writeln!(
                src,
                "        include_bytes!(concat!(env!(\"OUT_DIR\"), \"/{file}\")),"
            )
            .unwrap();
        }
        src.push_str("    ],\n");
    }
    src.push_str("];\n\n");

    let ttf_path = assets.join("fonts/AtkinsonHyperlegible-Bold.ttf");
    println!("cargo:rerun-if-changed={}", ttf_path.display());
    let ttf = fs::read(&ttf_path).unwrap();
    src.push_str(&font(&out_dir, &ttf, "label", LABEL_PX));
    src.push_str(&font(&out_dir, &ttf, "banner", BANNER_PX));

    fs::write(out_dir.join("assets.rs"), src).unwrap();
}
