//! Engines that can play each other, described by a short text spec:
//!
//! ```text
//! v4                              the 4.x engine, frozen
//! new                             the shipped engine and network
//! new:rfp_margin=90,se_depth=7    ...with parameters changed
//! new@path/to/net.jnn             ...with another network
//! new@hce                         ...with the hand-written evaluation
//! ```

use std::sync::Arc;

use jungle_core::position::Position;
use jungle_core::types::Move;
use jungle_engine::tt::log2_for;
use jungle_engine::{Evaluator, Limits, Network, Params, Searcher};

/// Two of these exist in a run, so their size does not matter.
#[allow(clippy::large_enum_variant)]
#[derive(Clone)]
pub enum Spec {
    V4,
    New {
        evaluator: Evaluator,
        params: Params,
    },
}

/// The network compiled into nothing here: read from the repository, so the
/// lab always measures the file a build would embed.
pub const SHIPPED_NETWORK: &str =
    concat!(env!("CARGO_MANIFEST_DIR"), "/../jungle-game/net/jungle.jnn");

pub fn load_network(path: &str) -> Result<Arc<Network>, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("{path}: {e}"))?;
    Ok(Arc::new(
        Network::from_bytes(&bytes).map_err(|e| format!("{path}: {e}"))?,
    ))
}

impl Spec {
    pub fn parse(text: &str) -> Result<Spec, String> {
        if text == "v4" {
            return Ok(Spec::V4);
        }
        // The parameter list starts at the last ':' that is not a drive letter.
        let (head, overrides) = match text.rfind(':') {
            Some(i) if text[i + 1..].contains('=') => (&text[..i], &text[i + 1..]),
            _ => (text, ""),
        };
        let evaluator = match head.strip_prefix("new") {
            Some("") => Evaluator::Network(load_network(SHIPPED_NETWORK)?),
            Some("@hce") => Evaluator::Handcrafted,
            Some(rest) if rest.starts_with('@') => Evaluator::Network(load_network(&rest[1..])?),
            _ => return Err(format!("unknown engine {text:?}")),
        };
        let mut params = Params::default();
        params.apply(overrides)?;
        Ok(Spec::New { evaluator, params })
    }

    pub fn player(&self) -> Player {
        match self {
            Spec::V4 => Player::V4(Box::new(jungle_search::Searcher::new(16))),
            Spec::New { evaluator, params } => {
                Player::New(Box::new(Searcher::new(evaluator.clone(), *params, 14)))
            }
        }
    }
}

pub enum Player {
    V4(Box<jungle_search::Searcher>),
    New(Box<Searcher>),
}

impl Player {
    /// Forget everything: a new game begins.
    pub fn reset(&mut self) {
        match self {
            Player::V4(s) => s.reset(),
            Player::New(s) => s.reset(),
        }
    }

    /// Choose as the Arena asks: from a clean slate, within `nodes`.
    pub fn choose(&mut self, pos: &mut Position, nodes: u64) -> Option<(Move, i32)> {
        match self {
            Player::V4(s) => {
                s.reset();
                let limits = jungle_search::Limits::exact_nodes(nodes);
                let r = s.think(pos, &limits);
                r.best_move.map(|m| (m, r.score))
            }
            Player::New(s) => {
                s.resize(log2_for(nodes));
                s.reset();
                let r = s.think(pos, &Limits::nodes(nodes));
                r.best_move.map(|m| (m, r.score))
            }
        }
    }

    /// Choose within a time limit, keeping what was learned, as the site does.
    pub fn choose_timed(&mut self, pos: &mut Position, ms: u64) -> Option<(Move, i32)> {
        match self {
            Player::V4(s) => {
                let limits = jungle_search::Limits {
                    full_movetime: true,
                    ..jungle_search::Limits::movetime(ms)
                };
                let r = s.think(pos, &limits);
                r.best_move.map(|m| (m, r.score))
            }
            Player::New(s) => {
                s.resize(20);
                let limits = Limits {
                    full_movetime: true,
                    ..Limits::movetime(ms)
                };
                let r = s.think(pos, &limits);
                r.best_move.map(|m| (m, r.score))
            }
        }
    }
}
