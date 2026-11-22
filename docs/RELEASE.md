# Release 3.1.0 — evidence

The record that `jungle_prompt.md`'s milestones ask for: artifacts, hashes,
toolchain, test commands and outcomes, browser coverage, and the status of the
deployment and Arena steps. Facts in the tables come from the build outputs via
`node tools/release-notes.mjs`.

**Date:** 2026-11-22 · **Branch:** `Arena-webassembly` · **Built on:** Windows 10, local

## Artifacts (local release build)

**What changed since 3.0.0** (the brief's two new requirements):

- **`github-url` is a required metadata field.** It sits in the WIT's `record
  metadata` after `code-agent`. `info()` reports
  `https://github.com/xmiao76/claude_cc_jungle_web`, taken from `repository` in
  `rust/Cargo.toml`. Admission check #6 rejects a missing, empty or non-GitHub
  URL, using the Arena's own pattern. The menu links the repository, and the
  Download panel shows it.
- **Hard thinks for at most one second per move**, measured from the shell's
  request with the worker messaging inside it. It uses the whole second unless
  the move is forced or a win or loss is proven. Easy and Medium are unchanged
  (depth 3 and 5), with the same 1 s ceiling. The Arena entrant is unchanged in
  behaviour; it has no clock.

`release/` (`npm run release`) holds the two final files:

- **`jungle-claude-3.1.0.wasm`**, the Arena entrant, with its `.sha256`,
  `manifest.json` and `jungle.wit`. `npm run verify` re-checks it, and
  `npm start` opens it in the conformance host.
- **`claude-jungle-3.1.0.html`** (868,638 bytes), the whole game in one
  self-contained file: double-click it to play offline. It embeds the entrant
  above for its download button. `tests/e2e/single-file.spec.mjs` opens it from
  `file://` in Chromium, WebKit and Edge, plays, undoes during a search,
  checks that no request leaves the page, and checks that the downloaded
  `.wasm` is byte-identical to the release file.

| File | Bytes | SHA-256 |
|---|---|---|
| `arena/jungle-claude-3.1.0.wasm` | 385760 | `df630c97c698bd369ae919246972bd8704efcdfe7cee7957f3d4a9e861e3be2b` |
| `conformance/fixture/jungle-fixture-1.0.0.wasm` | 33736 | `73fde599fef2f6a6cb528a39d2e146f4d1b4302b7c9b441c9a1b9f449230fd42` |
| `rules/desktop-jungle-v1.json` (= `rules-digest`) | 1105 | `a0936f1eee833dd11107ed581dc7c5c2f72f0612d9fc7055c93a1d2fbb0c3d63` |
| `wasm/jungle_wasm_bg.wasm` (site engine) | 100710 | `5ce4778523fc75c65d2afaf2885a133f66ea7032b336b39925b65d3950ba9bcf` |

Rebuilding from clean on the same machine reproduces the entrant byte for byte.
A Linux build (CI) will differ: panic-location paths use `/`, not `\`, and stable
Rust cannot strip them. Whatever bytes are deployed carry their own hash in
`arena/manifest.json`, and the menu's download verifies it.

## `info()` of the entrant

| Field | Value |
|---|---|
| title | Claude Jungle |
| game-version | 3.1.0 |
| model | Claude Opus 5.5 |
| code-agent | Claude Code |
| github-url | https://github.com/xmiao76/claude_cc_jungle_web |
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
| 2 | Playable standalone | ✅ | `tests/e2e/game.spec.mjs`: boot, identity (including the GitHub link), human move by clicks with an AI reply, undo, flip, mute, playing Blue (AI opens; clicks mapped through the flip), undo during a long search (the worker is restarted at once and the stale reply never lands), main thread free during the search, a scripted game to a verified terminal position, a full AI-vs-AI game, and **every Hard move of a full AI-vs-AI game on the clock within 1 s of its request**. Unit tests cover pointer mapping in both orientations, all four first-mover combinations, undo during thought, request ids, restart races, and the one-second deadline the controller sets for each AI request (`tests/js/`). Timings below. |
| 3 | Arena binary | ✅ | `npm run test:arena`: all 7 admission checks (#6 now requires `github-url`; `tests/js/admission.test.mjs` covers its accepted and rejected shapes); core and foreign-world files rejected; `info()` before `init`; determinism (fresh instance, second instance, renders in between); 4 live instances isolated; flip differs and the same input is byte-identical; jump, capture, den, draw, immobilization, forfeit and direct-seek snapshots each present exactly one valid frame; 500k nodes under 5 s. The renderer's own tests classify every piece in both orientations and pin golden frames. |
| 4 | Cross-build parity | ✅ | The release binary's `choose-move` equals the native policy (`jungle choose`) on 24 representative queries. The JS referee equals the Rust adjudicator ply by ply over 40 seeded games (`jungle walk`). The site's node-budget AI is the Arena policy (`bridge.rs`). `tests/e2e/parity.spec.mjs`: the site's canvas and the component's frame show the same piece on every land square, unflipped and flipped, in Chromium, WebKit and Edge. |
| 5 | End-to-end games | ✅ locally · ⏳ against the published site | `tests/e2e/conformance.spec.mjs` loads the served release bytes (hash checked against the manifest) into the browser host, admits them and plays against the fixture as Red and as Blue: release won both, every revision rendered on both boards, no board problems. Repeating this against the deployed site (`JUNGLE_BASE_URL=https://claude-jungle.pages.dev npm run test:e2e`) is pending the deploy. |
| 6 | Arena upload | ⏳ pending your go-ahead | Upload `jungle-claude-3.1.0.wasm` at https://jungle-leaderboard.pages.dev/arena/upload/, play each seat and a self-match, reopen the replay, and record the outcomes here. |

### Conformance host, local (Chromium), release vs fixture, medium, seed 20261120, 20,000 nodes

| Red | Blue | Result | Revisions | Slowest move |
|---|---|---|---|---|
| Claude Jungle 3.1.0 | Fixture | Red won, den | 49 | 7 ms |
| Fixture | Claude Jungle 3.1.0 | Blue won, den | 32 | 6 ms |

In Node, the release against itself under the same settings also ends in a
referee result (no forfeit), with every revision rendered on both boards.

## Test commands and outcomes (final run)

| Command | Outcome |
|---|---|
| `npm run test:rust` | 166 passed, 0 failed |
| `.venv/Scripts/python -m pytest` | 191 passed (slow corpus regeneration included) |
| `npm run test:js` | 60 passed |
| `npm run test:wasm` | all smoke checks passed (Hard spends a 500 ms budget and stops at 1 s when asked for 5; 2.0M nps, depth 15 in wasm) |
| `npm run test:arena` | 14 passed |
| `node tools/admission.mjs public/arena/jungle-claude-3.1.0.wasm` | ADMITTED |
| `npm run verify` | all 7 admission checks, determinism, and three full matches passed |
| `npm run test:e2e` (`--project` chromium, webkit, msedge, one at a time) | Chromium 15/15. WebKit 14/15 on the full run: the new undo-on-the-clock test raced the game's start (a test bug); fixed, it passes in WebKit and Chromium. Edge 14/14 on the run before that test and the 100 ms reserve were added; the final Edge run was stopped for low memory on this machine and is still to do. |
| `cargo clippy --all-targets -- -D warnings` (+ wasm32 for the components) | clean |

## Browser coverage

| Browser | Engine | Result |
|---|---|---|
| Chrome (Chromium 1.61 build) | Blink | ✅ all 15 E2E tests |
| Edge (installed, `channel: msedge`) | Blink | ✅ 14 E2E tests (before the last test was added; re-run pending) |
| Safari engine (Playwright WebKit) | WebKit | ✅ all 15 E2E tests (one after a test fix) |
| Firefox (Playwright) | Gecko | ⚠️ not run locally: the browser needs the Visual C++ runtime (`msvcp140_1.dll`), which this machine lacks. CI runs Firefox on Linux. |
| Safari (macOS) | WebKit | not available here; covered by the WebKit engine above |

## Timings (local, Playwright, one browser at a time)

| Browser | Cold load | Engine boot | Easy | Medium | Hard |
|---|---|---|---|---|---|
| chromium | 257 ms | 93 ms | 3 ms, depth 3 | 4 ms, depth 5 | 901 ms, depth 14 (1.7M nodes) |
| webkit | 484 ms | 187 ms | 6 ms, depth 3 | 15 ms, depth 5 | 916 ms, depth 14 (1.2M nodes) |
| msedge (60 ms reserve) | 306 ms | 116 ms | 3 ms, depth 3 | 4 ms, depth 5 | 940 ms, depth 15 (1.9M nodes) |

Each is one move from the opening, timed on the page from the request to the
reply, with the deadline the game sets: one second less a 100 ms reserve for
the way back. The Edge row is from the earlier run with a 60 ms reserve; the
slowest move of 404 measured then (969 ms) is why the reserve went to 100 ms. Easy and Medium are depth-limited (3 and 5), so they answer at
once. Hard spends its second: 3.0.0's 2.5 s reached depth 15-16 (4.2-5.0M
nodes); the one-second limit still reaches depth 14-15. The Arena entrant is
bounded by nodes: in Node, 20,000 nodes take a few milliseconds and 500,000
well under a second.

### Every Hard move of a full game within one second (milestone 2)

`tests/e2e/game.spec.mjs`: a Hard AI-vs-AI game on the real clock, as players
get it (no node budget). The controller times every move from its request to
the reply reaching the page (`reports/hard-game-<browser>.json`).

| Browser | Plies | Result | Median move | Slowest move | Moves over 1 s |
|---|---|---|---|---|---|
| chromium | 100 | draw, no-capture | 901 ms | 906 ms | 0 |
| webkit | 161 | draw, no-capture | 901 ms | 958 ms | 0 |
| msedge (60 ms reserve) | 204 | draw, no-capture | 940 ms | 966 ms | 0 |

## Deployment

Not yet deployed. `npm run deploy` needs `wrangler login` to the Cloudflare
account, and it publishes the site. After the deploy:

1. Open https://claude-jungle.pages.dev: the menu loads and the identity shows.
2. `curl -sI https://claude-jungle.pages.dev/arena/jungle-claude-3.1.0.wasm` reports `content-type: application/wasm`.
3. The menu's **Download Arena .wasm** reports the SHA-256 as verified.
4. Run `JUNGLE_BASE_URL=https://claude-jungle.pages.dev npm run test:e2e`. This covers the deployed bytes in the conformance host in both colours, and a full game.
5. Record the deployed hash and outcomes here.
