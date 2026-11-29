//! The entrant's identity: the one constants module behind `info()`, the site
//! menu, the release filename and the README.
//!
//! `info()` reads these through [`metadata`]; the site's menu reads the same
//! values from the site engine's `engineInfo`; `tools/package-component.mjs`
//! names the release file from the built component's own `info()`
//! (`tools/lib/identity.mjs`); and `tools/release.mjs` writes the README's
//! release block from that same `info()`. Nothing else spells them out.
//!
//! The Arena groups entries by `title`, which the brief composes from the
//! identity -- `<model> · <code-agent>`, plus ` · <model-platform>` when the
//! platform is neither empty nor `official` -- and never from the version. A
//! new `game-version` under the same title is a new release of the same
//! program; a different model, agent or platform is a different program.

/// The workspace version (`rust/Cargo.toml`); also `package.json`'s.
pub const GAME_VERSION: &str = env!("CARGO_PKG_VERSION");
/// The AI model that wrote the game.
pub const MODEL: &str = "Claude-Opus-5.5";
/// The harness that drove the model.
pub const CODE_AGENT: &str = "ClaudeCode";
/// The service the model ran through. `official` is the model maker's own
/// service: reported as is, but adds nothing to the title or the filename.
pub const MODEL_PLATFORM: &str = "official";
/// The platform the brief leaves out of the title and the filename.
pub const OFFICIAL_PLATFORM: &str = "official";
/// Between the title's parts.
pub const TITLE_SEPARATOR: &str = " · ";
/// The public repository holding this game's source: the WIT's `github-url`.
/// One source, `rust/Cargo.toml` `[workspace.package] repository`, which
/// `tools/build.mjs` checks against `package.json`.
pub const GITHUB_URL: &str = env!("CARGO_PKG_REPOSITORY");
/// The engine's own version: 4.0 adds the `desktop-jungle-v2` threefold
/// repetition draw to adjudication and rebuilds a snapshot's repetition keys
/// from its no-capture window.
pub const ENGINE_VERSION: &str =
    "jungle-search 4.0: alpha-beta PVS with quiescence, threefold-aware";
/// The rules profile, kept once in `build.rs`.
pub const RULES_ID: &str = env!("JUNGLE_RULES_ID");
/// SHA-256 of `rules/<RULES_ID>.json`; `build.rs` refuses to build if the file
/// stops hashing to this.
pub const RULES_DIGEST: &str = env!("JUNGLE_RULES_DIGEST");
/// The compiler that built this, captured by `build.rs`.
pub const RUSTC_VERSION: &str = env!("JUNGLE_RUSTC_VERSION");

/// The longest any field may be: the Arena's admission check.
pub const MAX_FIELD_CHARS: usize = 160;

/// The platform as the title shows it: `None` when it is empty or `official`.
pub fn titled_platform(platform: &str) -> Option<&str> {
    let p = platform.trim();
    (!p.is_empty() && p != OFFICIAL_PLATFORM).then_some(p)
}

/// The title's parts in order, trimmed, for callers that must not allocate
/// (the renderer's footer). Join them with [`TITLE_SEPARATOR`].
pub fn title_parts() -> [Option<&'static str>; 3] {
    [
        Some(MODEL.trim()),
        Some(CODE_AGENT.trim()),
        titled_platform(MODEL_PLATFORM),
    ]
}

/// The brief's title rule, for any identity: `<model> · <code-agent>`, plus
/// ` · <platform>` when the platform is neither empty nor `official`. Each
/// part verbatim but trimmed, never slugified; no version.
pub fn compose_title(model: &str, code_agent: &str, platform: &str) -> String {
    let mut title = format!("{}{TITLE_SEPARATOR}{}", model.trim(), code_agent.trim());
    if let Some(p) = titled_platform(platform) {
        title.push_str(TITLE_SEPARATOR);
        title.push_str(p);
    }
    title
}

/// This program's title: the Arena's grouping key.
pub fn title() -> String {
    compose_title(MODEL, CODE_AGENT, MODEL_PLATFORM)
}

/// Whether `url` is a GitHub repository URL as the Arena's admission reads it:
/// `https://github.com/<owner>/<repo>`, optionally with one trailing slash.
/// The same rule as the Arena's pattern
/// `^https://github\.com/[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?/[A-Za-z0-9._-]+/?$`
/// (and `public/js/github-url.js`), written out so no regex crate is needed.
pub fn is_github_repo_url(url: &str) -> bool {
    let Some(path) = url.strip_prefix("https://github.com/") else {
        return false;
    };
    let path = path.strip_suffix('/').unwrap_or(path);
    let Some((owner, repo)) = path.split_once('/') else {
        return false;
    };
    let owner_ok = !owner.is_empty()
        && owner.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !owner.starts_with('-')
        && !owner.ends_with('-');
    let repo_ok = !repo.is_empty()
        && repo
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    owner_ok && repo_ok
}

/// Where the engine runs, which is the one field the two builds report
/// differently.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Runtime {
    /// The Arena entrant: a Component Model binary.
    Component,
    /// The standalone site: wasm-bindgen, in a Web Worker or -- in the
    /// single-file build, when a browser refuses one -- on the page's main
    /// thread. The page appends which.
    Site,
}

/// The metadata fields `info()` may report empty; every other one must be
/// non-empty (admission check #6).
pub const OPTIONAL_FIELDS: [&str; 2] = ["engine-version", "model-platform"];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Metadata {
    pub title: String,
    pub game_version: String,
    pub model: String,
    pub code_agent: String,
    pub model_platform: String,
    pub github_url: String,
    pub engine_version: String,
    pub runtime: String,
    pub rules_id: String,
    pub rules_digest: String,
}

pub fn runtime(r: Runtime) -> String {
    match r {
        Runtime::Component => {
            format!("Rust {RUSTC_VERSION}, wasm32-unknown-unknown, WebAssembly Component Model")
        }
        Runtime::Site => {
            format!("Rust {RUSTC_VERSION}, wasm32-unknown-unknown, WebAssembly via wasm-bindgen")
        }
    }
}

pub fn metadata(r: Runtime) -> Metadata {
    Metadata {
        title: title(),
        game_version: GAME_VERSION.into(),
        model: MODEL.trim().into(),
        code_agent: CODE_AGENT.trim().into(),
        model_platform: MODEL_PLATFORM.trim().into(),
        github_url: GITHUB_URL.into(),
        engine_version: ENGINE_VERSION.into(),
        runtime: runtime(r),
        rules_id: RULES_ID.into(),
        rules_digest: RULES_DIGEST.into(),
    }
}

impl Metadata {
    /// Every field under its WIT name, in WIT order.
    pub fn fields(&self) -> [(&'static str, &str); 10] {
        [
            ("title", &self.title),
            ("game-version", &self.game_version),
            ("model", &self.model),
            ("code-agent", &self.code_agent),
            ("model-platform", &self.model_platform),
            ("github-url", &self.github_url),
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

    fn has_invisible(value: &str) -> bool {
        value.chars().any(|c| {
            c.is_control()
                || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}')
        })
    }

    #[test]
    fn every_field_passes_admission() {
        for r in [Runtime::Component, Runtime::Site] {
            for (name, value) in metadata(r).fields() {
                if !OPTIONAL_FIELDS.contains(&name) {
                    assert!(!value.is_empty(), "{name} is empty");
                }
                assert!(value.chars().count() <= MAX_FIELD_CHARS, "{name} too long");
                assert!(
                    !has_invisible(value),
                    "{name} has a control or invisible character"
                );
                assert_eq!(value, value.trim(), "{name} has padding");
            }
        }
    }

    #[test]
    fn identity_is_exact() {
        let m = metadata(Runtime::Component);
        assert_eq!(m.title, "Claude-Opus-5.5 · ClaudeCode");
        assert_eq!(m.model, "Claude-Opus-5.5");
        assert_eq!(m.code_agent, "ClaudeCode");
        // Stored as agreed, even though the title leaves it out.
        assert_eq!(m.model_platform, "official");
        assert_eq!(m.rules_id, "desktop-jungle-v2");
        assert_eq!(
            m.rules_digest,
            "a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57"
        );
        assert_eq!(m.game_version, "4.0.0");
        assert_eq!(
            m.github_url,
            "https://github.com/xmiao76/claude_cc_jungle_web"
        );
        assert!(
            !m.title.contains(&m.game_version),
            "the title never has the version"
        );
    }

    #[test]
    fn the_title_follows_the_briefs_rule() {
        let t = |p| compose_title("Claude-Opus-5.5", "ClaudeCode", p);
        assert_eq!(t("official"), "Claude-Opus-5.5 · ClaudeCode");
        assert_eq!(
            t(""),
            "Claude-Opus-5.5 · ClaudeCode",
            "empty names like official"
        );
        assert_eq!(t("  "), "Claude-Opus-5.5 · ClaudeCode");
        assert_eq!(
            t("SomeProvider"),
            "Claude-Opus-5.5 · ClaudeCode · SomeProvider"
        );
        assert_eq!(
            compose_title(" Claude-Opus-5.5 ", " ClaudeCode", " Some Provider "),
            "Claude-Opus-5.5 · ClaudeCode · Some Provider",
            "parts are trimmed, never slugified"
        );
        let joined: Vec<&str> = title_parts().into_iter().flatten().collect();
        assert_eq!(joined.join(TITLE_SEPARATOR), title());
    }

    #[test]
    fn github_url_is_a_repository_url() {
        assert!(is_github_repo_url(GITHUB_URL), "{GITHUB_URL}");
        for good in [
            "https://github.com/a/b",
            "https://github.com/a-b/c.d_e-f/",
            "https://github.com/xmiao76/claude_cc_jungle_web",
        ] {
            assert!(is_github_repo_url(good), "{good}");
        }
        for bad in [
            "",
            "https://github.com/",
            "https://github.com/owner",
            "https://github.com/owner/",
            "https://github.com/owner/repo/tree/main",
            "https://github.com/-owner/repo",
            "https://github.com/owner-/repo",
            "https://github.com/ow_ner/repo",
            "http://github.com/owner/repo",
            "https://gitlab.com/owner/repo",
            "https://github.com.evil/owner/repo",
            " https://github.com/owner/repo",
            "https://github.com/owner/repo//",
            "javascript:alert(1)",
        ] {
            assert!(!is_github_repo_url(bad), "{bad:?}");
        }
    }
}
