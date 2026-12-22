//! The game layer both release builds share.
//!
//! The engine (`jungle-core`'s rules and board, `jungle-engine`'s search) speaks
//! its own vocabulary: `Color::Blue` is the bottom player and `Color::Black` the
//! top. The Arena contract and the site's UI speak `desktop-jungle-v2`'s: `red`
//! is the bottom player (den 59) and `blue` the top (den 3). This crate is where
//! the two meet, and [`side`] is the only module allowed to translate between
//! them -- the two enums share the numbers 0 and 1 with opposite colour names,
//! so a cast that "works" is a bug waiting for a rename.
//!
//! Everything here is host-agnostic: no wasm-bindgen, no WIT types, no clock.
//! `cargo test` therefore covers the Arena adapter's logic and the site
//! bridge's on the host, exactly as `jungle-wasm/src/session.rs` does.

pub mod adjudicate;
pub mod brain;
pub mod metadata;
pub mod policy;
pub mod rng;
pub mod side;
pub mod terrain;
pub mod wire;

pub use adjudicate::{legal_moves, outcome, Outcome};
pub use policy::{Level, Policy};
pub use side::Side;
pub use terrain::{terrain, Terrain};
pub use wire::{Phase, PlyMove, Snapshot, WireError, WirePiece};
