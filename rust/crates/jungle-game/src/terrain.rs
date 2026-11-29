//! Board terrain in wire vocabulary.
//!
//! The engine names its den and trap masks by engine colour (`TRAPS_BLUE` is
//! *red's* traps here); this module answers the same questions by [`Side`], so
//! the renderer never touches an engine colour.

use jungle_core::bitboard::{bb, home_traps, own_den, RIVER};

use crate::side::Side;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Terrain {
    Land,
    Water,
    /// A trap guarding this side's den: it weakens the *other* side's pieces.
    Trap(Side),
    /// This side's own den.
    Den(Side),
}

pub fn terrain(square: usize) -> Terrain {
    let s = square as u8;
    for side in [Side::Red, Side::Blue] {
        if own_den(side.color().index()) == s {
            return Terrain::Den(side);
        }
        if home_traps(side.color().index()) & bb(s) != 0 {
            return Terrain::Trap(side);
        }
    }
    if RIVER & bb(s) != 0 {
        Terrain::Water
    } else {
        Terrain::Land
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_the_rules_profile() {
        // rules/desktop-jungle-v2.json
        let water = [22, 23, 25, 26, 29, 30, 32, 33, 36, 37, 39, 40];
        for s in 0..63 {
            let t = terrain(s);
            match s {
                59 => assert_eq!(t, Terrain::Den(Side::Red)),
                3 => assert_eq!(t, Terrain::Den(Side::Blue)),
                52 | 58 | 60 => assert_eq!(t, Terrain::Trap(Side::Red)),
                2 | 4 | 10 => assert_eq!(t, Terrain::Trap(Side::Blue)),
                _ if water.contains(&s) => assert_eq!(t, Terrain::Water),
                _ => assert_eq!(t, Terrain::Land, "square {s}"),
            }
        }
    }
}
