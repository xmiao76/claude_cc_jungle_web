//! The pictures, unpacked: one run of pixels, in the order `build.rs` packs them
//! -- the field, traps, dens, tokens (red's eight then blue's), result banners.

use jungle_game::Side;

use crate::assets::{ART, ART_BYTES, BANNER_H, BANNER_W, CELL};
use crate::canvas::Sprite;
use crate::{FRAME_BYTES, HEIGHT, WIDTH};

const SQUARE: usize = CELL * CELL * 4;
const BANNER: usize = BANNER_W * BANNER_H * 4;
const TRAPS: usize = FRAME_BYTES;
const DENS: usize = TRAPS + 2 * SQUARE;
const TOKENS: usize = DENS + 2 * SQUARE;
const BANNERS: usize = TOKENS + 16 * SQUARE;
const _: () = assert!(BANNERS + 3 * BANNER == ART_BYTES && FRAME_BYTES == WIDTH * HEIGHT * 4);

pub(crate) const fn index(side: Side) -> usize {
    match side {
        Side::Red => 0,
        Side::Blue => 1,
    }
}

pub(crate) struct Art(Vec<u8>);

impl Art {
    pub fn unpack() -> Art {
        // The blob is written by this crate's own build script, and every test
        // of the renderer goes through here, so it cannot fail in the field.
        let mut pixels = miniz_oxide::inflate::decompress_to_vec_with_limit(ART, ART_BYTES)
            .expect("the packed art inflates");
        assert_eq!(pixels.len(), ART_BYTES, "the packed art is complete");
        // Undo the differences build.rs took from the pixel before.
        for i in 4..pixels.len() {
            pixels[i] = pixels[i].wrapping_add(pixels[i - 4]);
        }
        Art(pixels)
    }

    /// The whole board, without the squares that belong to a side.
    pub fn field(&self) -> &[u8] {
        &self.0[..FRAME_BYTES]
    }

    fn square(&self, at: usize) -> Sprite<'_> {
        Sprite {
            pixels: &self.0[at..at + SQUARE],
            w: CELL,
            h: CELL,
        }
    }

    pub fn trap(&self, side: Side) -> Sprite<'_> {
        self.square(TRAPS + index(side) * SQUARE)
    }

    pub fn den(&self, side: Side) -> Sprite<'_> {
        self.square(DENS + index(side) * SQUARE)
    }

    fn token_at(side: Side, rank: u8) -> usize {
        TOKENS + (index(side) * 8 + rank as usize - 1) * SQUARE
    }

    /// `rank` 1 (rat) to 8 (elephant); anything else has no picture.
    pub fn token(&self, side: Side, rank: u8) -> Option<Sprite<'_>> {
        (1..=8)
            .contains(&rank)
            .then(|| self.square(Self::token_at(side, rank)))
    }

    /// Replace a token's pixels: the renderer adds its caption this way.
    pub fn set_token(&mut self, side: Side, rank: u8, pixels: &[u8]) {
        let at = Self::token_at(side, rank);
        self.0[at..at + SQUARE].copy_from_slice(pixels);
    }

    /// The result sign, by winner.
    pub fn banner(&self, winner: Option<Side>) -> Sprite<'_> {
        let at = BANNERS + winner.map_or(2, index) * BANNER;
        Sprite {
            pixels: &self.0[at..at + BANNER],
            w: BANNER_W,
            h: BANNER_H,
        }
    }
}
