# Release 3.0.0 — evidence

The record that `jungle_prompt.md`'s milestones ask for: artifacts, hashes,
toolchain, test commands and outcomes, browser coverage, and the status of the
deployment and Arena steps. Facts in the tables come from the build outputs via
`node tools/release-notes.mjs`.

**Date:** 2026-11-21 · **Branch:** `Arena-webassembly` · **Built on:** Windows 10, local

## Artifacts (local release build)

`release/` (`npm run release`) holds the two final files:

- **`jungle-claude-3.0.0.wasm`**, the Arena entrant, with its `.sha256`,
  `manifest.json` and `jungle.wit`. `npm run verify` re-checks it, and
  `npm start` opens it in the conformance host.
- **`claude-jungle-3.0.0.html`** (866,028 bytes), the whole game in one
  self-contained file: double-click it to play offline. It embeds the entrant
  above for its download button. `tests/e2e/single-file.spec.mjs` opens it from
  `file://` in Chromium, WebKit and Edge, plays, undoes during a search,
  checks that no request leaves the page, and checks that the downloaded
  `.wasm` is byte-identical to the release file.

| File | Bytes | SHA-256 |
|---|---|---|
| `arena/jungle-claude-3.0.0.wasm` | 385358 | `9a39ae65e2c5649dece14e7186dc62d720d858fafff92dfff833cce83496ab89` |
| `conformance/fixture/jungle-fixture-1.0.0.wasm` | 33348 | `2005ce450e2aa49313c33e8803c340f16956537069abe5803f893ee37c10915c` |
| `rules/desktop-jungle-v1.json` (= `rules-digest`) | 1105 | `a0936f1eee833dd11107ed581dc7c5c2f72f0612d9fc7055c93a1d2fbb0c3d63` |
| `wasm/jungle_wasm_bg.wasm` (site engine) | 100488 | `e50e74ee3e9f0051b4aa47c2c9dd3efa5576482e0ab958e31d5cb5f9cd65f055` |

Rebuilding from clean on the same machine reproduces the entrant byte for byte.
A Linux build (CI) will differ: panic-location paths use `/`, not `\`, and stable
Rust cannot strip them. Whatever bytes are deployed carry their own hash in
`arena/manifest.json`, and the menu's download verifies it.

## `info()` of the entrant

| Field | Value |
|---|---|
| title | Claude Jungle |
| game-version | 3.0.0 |
| model | Claude Opus 5.5 |
| code-agent | Claude Code |
| engine-version | jungle-search 3.0: alpha-beta PVS with quiescence |
| runtime | Rust 1.94.1, wasm32-unknown-unknown, WebAssembly Component Model |
| rules-id | desktop-jungle-v1 |
| rules-digest | a0936f1eee833dd11107ed581dc7c5c2f72f0612d9fc7055c93a1d2fbb0c3d63 |

WIT world (from `componentWit`): exactly
`import jungle:arena/display@1.0.0; export jungle:arena/game@1.0.0;`.

## Toolchain

| Tool | Version |
|---|---|
| rustc | 1.94.1 (pinned in `rust/rust-toolchain.toml`) |
| wasm-pack | 0.15.0 |
| wit-bindgen | 0.63.0 (exact) |
| @bytecodealliance/jco-transpile | 0.24.0 (exact; the Arena's transpiler) |
| esbuild, pngjs, @playwright/test | 0.28.2, 7.0.0, 1.61.1 (exact) |
| Node | 26.13.1 locally; CI uses 22 |

## Milestones

| # | Milestone | Status | Evidence |
|---|---|---|---|
| 1 | Rules and baseline | ✅ | `rules/desktop-jungle-v1.json` hashes to the digest; `jungle-game/build.rs` fails the build otherwise. The brief's 23 legality rows, 6 adjudication rows and opening handshake pass in Rust (`jungle-game/tests/conformance.rs`), Python (`tests/python/test_conformance.py`) and JS (`tests/js/referee.test.mjs`), all from one fixture file. The golden corpus was regenerated under the new trap rule, and both engines and the JS referee agree on all 10,000 positions. Start-position perft is unchanged. |
| 2 | Playable standalone | ✅ | `tests/e2e/game.spec.mjs`: boot, identity, human move by clicks with an AI reply, undo, flip, mute, playing Blue (AI opens; clicks mapped through the flip), undo during a Hard search (the worker is restarted at once and the stale reply never lands), main thread free during the search, a scripted game to a verified terminal position, a full AI-vs-AI game. Unit tests cover pointer mapping in both orientations, all four first-mover combinations, undo during thought, request ids and restart races (`tests/js/`). Timings below. |
| 3 | Arena binary | ✅ | `npm run test:arena`: all 7 admission checks; core and foreign-world files rejected; `info()` before `init`; determinism (fresh instance, second instance, renders in between); 4 live instances isolated; flip differs and the same input is byte-identical; jump, capture, den, draw, immobilization, forfeit and direct-seek snapshots each present exactly one valid frame; 500k nodes under 5 s. The renderer's own tests classify every piece in both orientations and pin golden frames. |
| 4 | Cross-build parity | ✅ | The release binary's `choose-move` equals the native policy (`jungle choose`) on 24 representative queries. The JS referee equals the Rust adjudicator ply by ply over 40 seeded games (`jungle walk`). The site's node-budget AI is the Arena policy (`bridge.rs`). `tests/e2e/parity.spec.mjs`: the site's canvas and the component's frame show the same piece on every land square, unflipped and flipped, in Chromium, WebKit and Edge. |
| 5 | End-to-end games | ✅ locally · ⏳ against the published site | `tests/e2e/conformance.spec.mjs` loads the served release bytes (hash checked against the manifest) into the browser host, admits them and plays against the fixture as Red and as Blue: release won both, every revision rendered on both boards, no board problems. Repeating this against the deployed site (`JUNGLE_BASE_URL=https://claude-jungle.pages.dev npm run test:e2e`) is pending the deploy. |
| 6 | Arena upload | ⏳ pending your go-ahead | Upload `jungle-claude-3.0.0.wasm` at https://jungle-leaderboard.pages.dev/arena/upload/, play each seat and a self-match, reopen the replay, and record the outcomes here. |

### Conformance host, local (Chromium), release vs fixture, medium, seed 20261120, 20,000 nodes

| Red | Blue | Result | Revisions | Slowest move |
|---|---|---|---|---|
| Claude Jungle 3.0.0 | Fixture | Red won, den | 49 | 13 ms |
| Fixture | Claude Jungle 3.0.0 | Blue won, den | 32 | 11 ms |

In Node, the release against itself under the same settings also ends in a
referee result (no forfeit), with every revision rendered on both boards.

## Test commands and outcomes (final run)

| Command | Outcome |
|---|---|
| `npm run test:rust` | 158 passed, 0 failed |
| `.venv/Scripts/python -m pytest` | 191 passed (slow corpus regeneration included) |
| `npm run test:js` | 48 passed |
| `npm run test:wasm` | all smoke checks passed (2.06M nps, depth 16 in wasm) |
| `npm run test:arena` | 14 passed |
| `node tools/admission.mjs public/arena/jungle-claude-3.0.0.wasm` | ADMITTED |
| `npm run test:e2e` (`--project` chromium, webkit, msedge) | 39 passed (13 per browser, including the single-file and `npm start` page tests) |
| `cargo clippy --all-targets -- -D warnings` (+ wasm32 for the components) | clean |

## Browser coverage

| Browser | Engine | Result |
|---|---|---|
| Chrome (Chromium 1.61 build) | Blink | ✅ all 10 E2E tests |
| Edge (installed, `channel: msedge`) | Blink | ✅ all 10 E2E tests |
| Safari engine (Playwright WebKit) | WebKit | ✅ all 10 E2E tests |
| Firefox (Playwright) | Gecko | ⚠️ not run locally: the browser needs the Visual C++ runtime (`msvcp140_1.dll`), which this machine lacks. CI runs Firefox on Linux. |
| Safari (macOS) | WebKit | not available here; covered by the WebKit engine above |

## Timings (local, Playwright, one browser at a time)

| Browser | Cold load | Engine boot | Easy | Medium | Hard |
|---|---|---|---|---|---|
| chromium | 250 ms | 96 ms | 3 ms, depth 3 | 3 ms, depth 5 | 2503 ms, depth 15 (4.2M nodes) |
| msedge | 344 ms | 135 ms | 3 ms, depth 3 | 4 ms, depth 5 | 2501 ms, depth 16 (5.0M nodes) |
| webkit | 367 ms | 168 ms | 15 ms, depth 3 | 15 ms, depth 5 | 2511 ms, depth 15 (4.4M nodes) |

Easy and Medium are depth-limited (3 and 5), so they answer at once. Hard uses
its 2.5 s clock. The Arena entrant is bounded by nodes: in Node, 20,000 nodes
take a few milliseconds and 500,000 well under a second.

## Deployment

Not yet deployed. `npm run deploy` needs `wrangler login` to the Cloudflare
account, and it publishes the site. After the deploy:

1. Open https://claude-jungle.pages.dev: the menu loads and the identity shows.
2. `curl -sI https://claude-jungle.pages.dev/arena/jungle-claude-3.0.0.wasm` reports `content-type: application/wasm`.
3. The menu's **Download Arena .wasm** reports the SHA-256 as verified.
4. Run `JUNGLE_BASE_URL=https://claude-jungle.pages.dev npm run test:e2e`. This covers the deployed bytes in the conformance host in both colours, and a full game.
5. Record the deployed hash and outcomes here.
