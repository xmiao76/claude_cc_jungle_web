//! The evaluation network both builds ship, and searchers that play with it.
//!
//! `net/jungle.jnn` is trained by `jungle-lab` (`rust/STRENGTH.md` says how, and
//! what it is worth). It is compiled in, so the Arena component needs no
//! import to reach it and the two builds cannot carry different ones.

use std::sync::{Arc, OnceLock};

use jungle_engine::{Evaluator, Network, Params, Searcher};

static NETWORK_FILE: &[u8] = include_bytes!("../net/jungle.jnn");

fn network() -> Arc<Network> {
    static PARSED: OnceLock<Arc<Network>> = OnceLock::new();
    PARSED
        .get_or_init(|| {
            // The file is part of the build and a test parses it, so a bad one
            // never leaves the workshop.
            Arc::new(Network::from_bytes(NETWORK_FILE).expect("the bundled network parses"))
        })
        .clone()
}

/// A searcher with the shipped network and constants, and a table of
/// `2^log2_entries` entries.
pub fn searcher(log2_entries: u32) -> Searcher {
    Searcher::new(
        Evaluator::Network(network()),
        Params::default(),
        log2_entries,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_bundled_network_parses() {
        assert!(network().width() >= 128);
    }
}
