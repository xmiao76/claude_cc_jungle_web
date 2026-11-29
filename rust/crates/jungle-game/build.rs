//! Fail the build unless the canonical rules profile hashes to the digest the
//! entrant reports, and record the compiler version for `info().runtime`.
//!
//! The rules identity lives here, once: `metadata::RULES_ID` and
//! `metadata::RULES_DIGEST` read it back through `JUNGLE_RULES_ID` and
//! `JUNGLE_RULES_DIGEST`, and the profile checked is `rules/<RULES_ID>.json`.

use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::process::Command;

/// The wire rules ID, and the SHA-256 of `rules/<RULES_ID>.json` as the brief
/// publishes it. The Arena admission tests check both end to end.
const RULES_ID: &str = "desktop-jungle-v2";
const RULES_DIGEST: &str = "a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57";

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let rules = manifest.join(format!("../../../rules/{RULES_ID}.json"));
    println!("cargo:rerun-if-changed={}", rules.display());
    let bytes =
        std::fs::read(&rules).unwrap_or_else(|e| panic!("cannot read {}: {e}", rules.display()));
    let hex: String = Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if hex != RULES_DIGEST {
        panic!(
            "rules/{RULES_ID}.json hashes to {hex}, not the rules-digest {RULES_DIGEST}. \
             It must be the brief's bytes exactly: LF endings, one final LF, no BOM \
             (see .gitattributes)."
        );
    }
    println!("cargo:rustc-env=JUNGLE_RULES_ID={RULES_ID}");
    println!("cargo:rustc-env=JUNGLE_RULES_DIGEST={RULES_DIGEST}");

    let rustc = std::env::var("RUSTC").unwrap_or_else(|_| "rustc".into());
    let version = Command::new(rustc)
        .arg("--version")
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.split_whitespace().nth(1).map(str::to_owned))
        .unwrap_or_else(|| "unknown".into());
    println!("cargo:rustc-env=JUNGLE_RUSTC_VERSION={version}");
}
