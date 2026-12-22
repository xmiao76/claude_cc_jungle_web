//! Glyph atlases and the few lines of text a frame shows, built without
//! allocating.

use jungle_game::metadata::{title_parts, GAME_VERSION, TITLE_SEPARATOR};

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
    pub bitmap: &'static [u8],
    pub glyphs: &'static [Glyph],
}

pub(crate) fn glyph(font: &Font, ch: char) -> Option<&'static Glyph> {
    font.glyphs.iter().find(|g| g.ch == ch)
}

/// The width `s` is drawn at, in pixels.
pub(crate) fn text_width(font: &Font, s: &str) -> i32 {
    s.chars()
        .map(|c| glyph(font, c).map_or(0, |g| g.advance))
        .sum()
}

/// Whole UTF-8 characters in a fixed buffer. A character that does not fit is
/// dropped whole, so the text is always valid and never cut through a
/// multi-byte character such as `·`.
pub(crate) struct Line<const N: usize> {
    buf: [u8; N],
    len: usize,
}

impl<const N: usize> Line<N> {
    const fn new() -> Self {
        Line {
            buf: [0; N],
            len: 0,
        }
    }

    /// False, and nothing written, when `ch` does not fit.
    fn push_char(&mut self, ch: char) -> bool {
        let n = ch.len_utf8();
        if self.len + n > N {
            return false;
        }
        ch.encode_utf8(&mut self.buf[self.len..self.len + n]);
        self.len += n;
        true
    }

    fn push_str(&mut self, s: &str) {
        for ch in s.chars() {
            if !self.push_char(ch) {
                break;
            }
        }
    }

    pub(crate) fn as_str(&self) -> &str {
        core::str::from_utf8(&self.buf[..self.len]).unwrap_or("")
    }
}

/// The longest reason line, in bytes: it must fit the banner.
const REASON_BYTES: usize = 64;

/// Printable ASCII and the middle dot only, truncated: reason strings come from
/// the host and are drawn, never trusted. The glyph atlas holds exactly these.
pub(crate) fn sanitized(s: &str) -> Line<REASON_BYTES> {
    let mut line = Line::new();
    for ch in s
        .chars()
        .filter(|&c| (' '..='~').contains(&c) || c == '\u{b7}')
    {
        if !line.push_char(ch) {
            break;
        }
    }
    line
}

/// "Elephant" from "elephant": a token's caption.
pub(crate) fn capitalized(name: &str) -> Line<16> {
    let mut line = Line::new();
    for (i, ch) in name.chars().enumerate() {
        line.push_char(if i == 0 { ch.to_ascii_uppercase() } else { ch });
    }
    line
}

/// "<title> <version> · rev N", e.g. "Claude-Opus-5.5 · ClaudeCode 4.0.0 · rev 42".
/// The title is composed from the identity constants by the same rule as
/// `info().title`.
pub(crate) fn footer(rev: u32) -> Line<96> {
    let mut line = Line::new();
    for (i, part) in title_parts().into_iter().flatten().enumerate() {
        if i > 0 {
            line.push_str(TITLE_SEPARATOR);
        }
        line.push_str(part);
    }
    line.push_str(" ");
    line.push_str(GAME_VERSION);
    line.push_str(TITLE_SEPARATOR);
    line.push_str("rev ");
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
    for &digit in digits[..d].iter().rev() {
        line.push_char(digit as char);
    }
    line
}
