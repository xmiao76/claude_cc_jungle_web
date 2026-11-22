//! Fail the build unless the canonical rules profile hashes to the digest the
//! entrant reports, and record the compiler version for `info().runtime`.

use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::process::Command;

/// Must equal `metadata::RULES_DIGEST`; `metadata::tests` checks the length and
/// the Arena admission tests check the value end to end.
const RULES_DIGEST: &str = "a0936f1eee833dd11107ed581dc7c5c2f72f0612d9fc7055c93a1d2fbb0c3d63";

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
    let rules = manifest.join("../../../rules/desktop-jungle-v1.json");
    println!("cargo:rerun-if-changed={}", rules.display());
    let bytes =
        std::fs::read(&rules).unwrap_or_else(|e| panic!("cannot read {}: {e}", rules.display()));
    let hex: String = Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if hex != RULES_DIGEST {
        panic!(
            "rules/desktop-jungle-v1.json hashes to {hex}, not the rules-digest {RULES_DIGEST}. \
             It must be the brief's bytes exactly: LF endings, one final LF, no BOM \
             (see .gitattributes)."
        );
    }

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
