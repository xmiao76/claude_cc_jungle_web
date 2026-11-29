//! The Jungle Arena entrant: `jungle:arena/competitor@1.0.0`.
//!
//! This file is only the binding layer. `wit_bindgen::generate!` reads the
//! contract verbatim from `wit/jungle.wit`; the four exports convert the
//! generated types to `jungle-game`'s and forward to [`adapter::Adapter`],
//! which holds all the behaviour and is tested on the host. Keep logic out of
//! here: anything that drifts into this file is only testable in a browser.
//!
//! The finished component imports exactly one thing, `display.present`. There
//! is no clock, no randomness source, no allocator import and no WASI: the
//! search is bounded by nodes (`jungle-search` without `js-clock`), randomness
//! is a seeded SplitMix64, and the art is compiled in by `jungle-render`.

pub mod adapter;

#[cfg(target_arch = "wasm32")]
mod bindings {
    wit_bindgen::generate!({
        world: "competitor",
        path: "../../../wit",
    });

    use std::cell::RefCell;

    use exports::jungle::arena::game::{
        Animal, Guest, Level, Metadata, Phase, Piece, PlyMove, Settings, Side, Snapshot,
    };
    use jungle_game::wire;

    use crate::adapter::{self, Adapter};

    thread_local! {
        // One instance, one seat, one match: the Arena never shares an
        // instance, and wasm32 here is single-threaded.
        static STATE: RefCell<Adapter> = const { RefCell::new(Adapter::new()) };
    }

    fn side_in(s: Side) -> jungle_game::Side {
        match s {
            Side::Red => jungle_game::Side::Red,
            Side::Blue => jungle_game::Side::Blue,
        }
    }

    fn rank_of(a: Animal) -> u8 {
        match a {
            Animal::Rat => 1,
            Animal::Cat => 2,
            Animal::Dog => 3,
            Animal::Wolf => 4,
            Animal::Leopard => 5,
            Animal::Tiger => 6,
            Animal::Lion => 7,
            Animal::Elephant => 8,
        }
    }

    fn snapshot_in(s: &Snapshot) -> wire::Snapshot {
        wire::Snapshot {
            rev: s.rev,
            board: s
                .board
                .iter()
                .map(|cell| {
                    cell.map(|Piece { owner, kind }| wire::WirePiece {
                        owner: side_in(owner),
                        rank: rank_of(kind),
                    })
                })
                .collect(),
            first_side: side_in(s.first_side),
            to_play: side_in(s.to_play),
            history: s
                .history
                .iter()
                .map(|m| wire::PlyMove::new(m.src, m.dst))
                .collect(),
            no_capture_plies: s.no_capture_plies,
            status: match s.status {
                Phase::Playing => wire::Phase::Playing,
                Phase::Won => wire::Phase::Won,
                Phase::Drawn => wire::Phase::Drawn,
                Phase::Forfeited => wire::Phase::Forfeited,
            },
            winner: s.winner.map(side_in),
            reason: s.reason.clone(),
        }
    }

    struct Entrant;

    impl Guest for Entrant {
        fn info() -> Metadata {
            let m = Adapter::info();
            Metadata {
                title: m.title,
                game_version: m.game_version,
                model: m.model,
                code_agent: m.code_agent,
                model_platform: m.model_platform,
                github_url: m.github_url,
                engine_version: m.engine_version,
                runtime: m.runtime,
                rules_id: m.rules_id,
                rules_digest: m.rules_digest,
            }
        }

        fn init(config: Settings) {
            let settings = adapter::Settings {
                seat: side_in(config.seat),
                level: match config.difficulty {
                    Level::Easy => jungle_game::Level::Easy,
                    Level::Medium => jungle_game::Level::Medium,
                    Level::Hard => jungle_game::Level::Hard,
                },
                seed: config.seed,
            };
            STATE.with(|s| s.borrow_mut().init(settings));
        }

        fn choose_move(state: Snapshot, legal: Vec<PlyMove>, node_budget: u32) -> u32 {
            let snap = snapshot_in(&state);
            let legal: Vec<wire::PlyMove> = legal
                .iter()
                .map(|m| wire::PlyMove::new(m.src, m.dst))
                .collect();
            STATE.with(|s| s.borrow_mut().choose_move(&snap, &legal, node_budget))
        }

        fn render(state: Snapshot, flipped: bool, progress: u16) {
            let snap = snapshot_in(&state);
            STATE.with(|s| {
                let mut adapter = s.borrow_mut();
                let frame = adapter.render(&snap, flipped, progress);
                jungle::arena::display::present(
                    jungle_render::WIDTH as u16,
                    jungle_render::HEIGHT as u16,
                    frame,
                );
            });
        }
    }

    export!(Entrant);
}
