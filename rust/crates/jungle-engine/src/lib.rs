//! The playing engine: a neural evaluation, exact den tactics and a
//! principal-variation search built to get the most out of every node.
//!
//! The Arena bounds a move by *visited positions*, not by time, so everything
//! here prefers knowing more per node to visiting more nodes. The rules, board
//! and move generator come from `jungle-core`; nothing here restates them.

pub mod clock;
pub mod history;
pub mod nnue;
pub mod params;
pub mod score;
pub mod search;
pub mod see;
pub mod tactics;
pub mod tt;

pub use nnue::Network;
pub use params::Params;
pub use score::{is_mate_score, mate_distance, mate_in, mated_in, INF, MATE, MAX_PLY};
pub use search::{Evaluator, Limits, SearchResult, Searcher};
