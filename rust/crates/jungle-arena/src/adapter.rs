//! Everything the entrant does, without the bindings.
//!
//! `lib.rs` converts the WIT types to `jungle-game`'s and calls in here; this
//! module is plain Rust, so `cargo test` exercises the Arena behaviour on the
//! host -- the same arrangement as `jungle-wasm/src/session.rs`.

use jungle_game::metadata::{metadata, Metadata, Runtime};
use jungle_game::wire::{PlyMove, Snapshot};
use jungle_game::{Level, Policy, Side};
use jungle_render::Renderer;

/// What `init` delivers.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Settings {
    pub seat: Side,
    pub level: Level,
    pub seed: u32,
}

/// Used if the host asks for a move without calling `init` first (the contract
/// says it will not). Medium, seed 0: still deterministic.
pub const DEFAULT_SETTINGS: Settings = Settings {
    seat: Side::Red,
    level: Level::Medium,
    seed: 0,
};

/// One instance's state. The Arena instantiates the component once per seat,
/// so this is per seat, per match; nothing is shared between instances.
pub struct Adapter {
    settings: Option<Settings>,
    /// Allocated on the first move: `info` and `render` never need the 8 MiB
    /// table, and the upload page's metadata check should stay cheap.
    policy: Option<Policy>,
    renderer: Option<Renderer>,
}

impl Default for Adapter {
    fn default() -> Self {
        Adapter::new()
    }
}

impl Adapter {
    pub const fn new() -> Adapter {
        Adapter {
            settings: None,
            policy: None,
            renderer: None,
        }
    }

    /// Available before `init`, and identical on every call.
    pub fn info() -> Metadata {
        metadata(Runtime::Component)
    }

    pub fn init(&mut self, settings: Settings) {
        self.settings = Some(settings);
    }

    pub fn settings(&self) -> Settings {
        self.settings.unwrap_or(DEFAULT_SETTINGS)
    }

    /// An index into `legal`. A pure function of its inputs and the `init`
    /// settings: the policy clears its search tables on every call, and the
    /// renderer's state is a separate object it never sees.
    pub fn choose_move(&mut self, state: &Snapshot, legal: &[PlyMove], node_budget: u32) -> u32 {
        let s = self.settings();
        let policy = self.policy.get_or_insert_with(Policy::new);
        let index = policy.choose(state, legal, node_budget, s.level, s.seed);
        // Belt and braces: an out-of-range index forfeits the game.
        if (index as usize) < legal.len() {
            index
        } else {
            0
        }
    }

    /// One frame, exactly `jungle_render::FRAME_BYTES` long.
    pub fn render(&mut self, state: &Snapshot, flipped: bool, progress: u16) -> &[u8] {
        self.renderer
            .get_or_insert_with(Renderer::new)
            .render(state, flipped, progress)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use jungle_game::adjudicate::{apply, legal_moves};
    use jungle_game::wire::WirePiece;
    use jungle_game::Phase;
    use jungle_render::FRAME_BYTES;

    fn settings(seat: Side, level: Level, seed: u32) -> Settings {
        Settings { seat, level, seed }
    }

    #[test]
    fn info_is_the_arena_identity() {
        let m = Adapter::info();
        assert_eq!(m.rules_id, "desktop-jungle-v2");
        assert_eq!(
            m.rules_digest,
            "a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57"
        );
        assert_eq!(m.title, "Claude-Opus-5.5 · ClaudeCode");
        assert_eq!(m.model_platform, "official");
        assert!(m.runtime.contains("Component Model"));
    }

    #[test]
    fn smoke_test_from_the_admission_checklist() {
        let mut a = Adapter::new();
        a.init(settings(Side::Red, Level::Medium, 1));
        let opening = Snapshot::opening(Side::Red);
        let legal = legal_moves(&opening.position().unwrap());
        assert_eq!(legal.len(), 24);
        let i = a.choose_move(&opening, &legal, 1_000);
        assert!(i < 24);
        assert_eq!(a.render(&opening, false, 1000).len(), FRAME_BYTES);
        assert_eq!(a.render(&opening, true, 1000).len(), FRAME_BYTES);
    }

    #[test]
    fn renders_do_not_change_choices() {
        let mut s = Snapshot::opening(Side::Red);
        for k in 0..6 {
            let l = legal_moves(&s.position().unwrap());
            s = apply(&s, l[(k * 5 + 1) % l.len()]).unwrap();
        }
        let legal = legal_moves(&s.position().unwrap());
        let mut fresh = Adapter::new();
        fresh.init(settings(Side::Red, Level::Medium, 20261120));
        let expected = fresh.choose_move(&s, &legal, 20_000);

        let mut busy = Adapter::new();
        busy.init(settings(Side::Red, Level::Medium, 20261120));
        for p in [0, 200, 400, 600, 800, 1000] {
            busy.render(&s, p % 400 == 0, p);
        }
        busy.choose_move(
            &Snapshot::opening(Side::Blue),
            &legal_moves(&Snapshot::opening(Side::Blue).position().unwrap()),
            5_000,
        );
        assert_eq!(busy.choose_move(&s, &legal, 20_000), expected);
    }

    #[test]
    fn hostile_inputs_never_produce_an_out_of_range_index() {
        let mut a = Adapter::new();
        // No init at all.
        let mut s = Snapshot::opening(Side::Red);
        assert_eq!(a.choose_move(&s, &[], 1_000), 0);
        s.board.truncate(5);
        let bogus = [PlyMove::new(200, 3), PlyMove::new(1, 2)];
        assert!(a.choose_move(&s, &bogus, 1_000) < 2);
        let mut s = Snapshot::opening(Side::Red);
        s.board[30] = Some(WirePiece {
            owner: Side::Red,
            rank: 1,
        }); // a second red rat
        assert!(a.choose_move(&s, &bogus, 1_000) < 2);
        assert_eq!(a.render(&s, false, 1000).len(), FRAME_BYTES);
    }

    #[test]
    fn plays_a_full_game_against_itself() {
        let mut red = Adapter::new();
        let mut blue = Adapter::new();
        red.init(settings(Side::Red, Level::Medium, 20261120));
        blue.init(settings(Side::Blue, Level::Medium, 20261120));
        let mut s = Snapshot::opening(Side::Red);
        while s.status == Phase::Playing {
            let legal = legal_moves(&s.position().unwrap());
            let seat = if s.to_play == Side::Red {
                &mut red
            } else {
                &mut blue
            };
            let i = seat.choose_move(&s, &legal, 5_000) as usize;
            assert!(i < legal.len());
            s = apply(&s, legal[i]).unwrap();
            assert!(s.rev < 2_000, "runaway game");
        }
        assert!(matches!(s.status, Phase::Won | Phase::Drawn));
        assert!([
            "den",
            "elimination",
            "immobilization",
            "repetition",
            "no-capture"
        ]
        .contains(&s.reason.as_str()));
    }
}
