//! The one place wire sides become engine colours.

use jungle_core::types::Color;

/// A player in the `desktop-jungle-v1` vocabulary.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash)]
pub enum Side {
    /// The bottom player: den 59, traps 52/58/60, moves first by default.
    Red,
    /// The top player: den 3, traps 2/4/10.
    Blue,
}

impl Side {
    /// The engine colour that plays this side.
    ///
    /// Red is the vendored engine's `Color::Blue` (bottom, `DEN_BLUE` = 59) and
    /// Blue is its `Color::Black` (top, `DEN_BLACK` = 3). Pinned by
    /// `tests::mapping_matches_the_opening_layout`.
    pub const fn color(self) -> Color {
        match self {
            Side::Red => Color::Blue,
            Side::Blue => Color::Black,
        }
    }

    pub const fn from_color(c: Color) -> Side {
        match c {
            Color::Blue => Side::Red,
            Color::Black => Side::Blue,
        }
    }

    pub const fn opponent(self) -> Side {
        match self {
            Side::Red => Side::Blue,
            Side::Blue => Side::Red,
        }
    }

    /// The wire / UI name.
    pub const fn name(self) -> &'static str {
        match self {
            Side::Red => "red",
            Side::Blue => "blue",
        }
    }

    pub fn parse(s: &str) -> Option<Side> {
        match s {
            "red" => Some(Side::Red),
            "blue" => Some(Side::Blue),
            _ => None,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jungle_core::bitboard::{own_den, DEN_BLACK, DEN_BLUE};
    use jungle_core::position::Position;
    use jungle_core::types::{animal, Piece};

    #[test]
    fn mapping_matches_the_opening_layout() {
        // desktop-jungle-v1: red rat 48, red elephant 42, blue lion 0, dens 59/3.
        let p = Position::startpos();
        assert_eq!(
            p.piece_at(48),
            Some(Piece::new(Side::Red.color(), animal::RAT))
        );
        assert_eq!(
            p.piece_at(42),
            Some(Piece::new(Side::Red.color(), animal::ELEPHANT))
        );
        assert_eq!(
            p.piece_at(0),
            Some(Piece::new(Side::Blue.color(), animal::LION))
        );
        assert_eq!(DEN_BLUE, 59, "red's den");
        assert_eq!(DEN_BLACK, 3, "blue's den");
        assert_eq!(own_den(Side::Red.color().index()), 59);
        assert_eq!(own_den(Side::Blue.color().index()), 3);
    }

    #[test]
    fn round_trips() {
        for s in [Side::Red, Side::Blue] {
            assert_eq!(Side::from_color(s.color()), s);
            assert_eq!(Side::parse(s.name()), Some(s));
            assert_eq!(s.opponent().opponent(), s);
        }
        assert_eq!(Side::parse("black"), None);
    }
}
