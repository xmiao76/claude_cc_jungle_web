//! The entrant's identity: the single source for `info()` and the site menu.
//!
//! The Arena groups entries by `title`, so it never changes between releases;
//! `game-version` does. The site's menu and its "Download Arena .wasm" panel
//! show these same strings, read from the same constants.

/// Never change: the Arena groups releases by title.
pub const TITLE: &str = "Claude Jungle";
/// The workspace version (`rust/Cargo.toml`); also `package.json`'s.
pub const GAME_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const MODEL: &str = "Claude Opus 5.5";
pub const CODE_AGENT: &str = "Claude Code";
/// The engine's own version: 3.0 is the `desktop-jungle-v1` rules (trapped
/// attackers, terminal order) and the exact node ceiling.
pub const ENGINE_VERSION: &str = "jungle-search 3.0: alpha-beta PVS with quiescence";
pub const RULES_ID: &str = "desktop-jungle-v1";
/// SHA-256 of `rules/desktop-jungle-v1.json`; `build.rs` refuses to build if
/// the file stops hashing to this.
pub const RULES_DIGEST: &str = "a0936f1eee833dd11107ed581dc7c5c2f72f0612d9fc7055c93a1d2fbb0c3d63";
/// The compiler that built this, captured by `build.rs`.
pub const RUSTC_VERSION: &str = env!("JUNGLE_RUSTC_VERSION");

/// The longest any field may be: the Arena's admission check.
pub const MAX_FIELD_CHARS: usize = 160;

/// Where the engine runs, which is the one field the two builds report
/// differently.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Runtime {
    /// The Arena entrant: a Component Model binary.
    Component,
    /// The standalone site: wasm-bindgen in a Web Worker.
    Site,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Metadata {
    pub title: String,
    pub game_version: String,
    pub model: String,
    pub code_agent: String,
    pub engine_version: String,
    pub runtime: String,
    pub rules_id: String,
    pub rules_digest: String,
}

pub fn runtime(r: Runtime) -> String {
    match r {
        Runtime::Component => format!(
            "Rust {RUSTC_VERSION}, wasm32-unknown-unknown, WebAssembly Component Model"
        ),
        Runtime::Site => format!(
            "Rust {RUSTC_VERSION}, wasm32-unknown-unknown, WebAssembly via wasm-bindgen in a Web Worker"
        ),
    }
}

pub fn metadata(r: Runtime) -> Metadata {
    Metadata {
        title: TITLE.into(),
        game_version: GAME_VERSION.into(),
        model: MODEL.into(),
        code_agent: CODE_AGENT.into(),
        engine_version: ENGINE_VERSION.into(),
        runtime: runtime(r),
        rules_id: RULES_ID.into(),
        rules_digest: RULES_DIGEST.into(),
    }
}

impl Metadata {
    pub fn fields(&self) -> [(&'static str, &str); 8] {
        [
            ("title", &self.title),
            ("game-version", &self.game_version),
            ("model", &self.model),
            ("code-agent", &self.code_agent),
            ("engine-version", &self.engine_version),
            ("runtime", &self.runtime),
            ("rules-id", &self.rules_id),
            ("rules-digest", &self.rules_digest),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_field_passes_admission() {
        for r in [Runtime::Component, Runtime::Site] {
            for (name, value) in metadata(r).fields() {
                assert!(!value.is_empty(), "{name} is empty");
                assert!(value.chars().count() <= MAX_FIELD_CHARS, "{name} too long");
                assert!(
                    !value.chars().any(|c| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')),
                    "{name} has a control or invisible character"
                );
            }
        }
    }

    #[test]
    fn identity_is_exact() {
        let m = metadata(Runtime::Component);
        assert_eq!(m.rules_id, "desktop-jungle-v1");
        assert_eq!(m.rules_digest.len(), 64);
        assert_eq!(m.title, "Claude Jungle");
        assert_eq!(m.game_version, "3.0.0");
    }
}
