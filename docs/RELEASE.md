# Release 5.0.0 — evidence

The record `jungle_prompt.md`'s milestones ask for: artifacts, hashes,
toolchain, test commands and outcomes, browser coverage, the strength report,
the screenshots, and the status of the deployment and Arena steps. Artifact
facts come from the build outputs (`node tools/release-notes.mjs`).

**Date:** 2026-12-22 · **Branch:** `Arena-Claude-5.6` · **Built on:** Windows 10, local

## What changed since 4.0.0

5.0.0 is about the brief's two quality goals. The rules and the release layout
are unchanged.

- **A new name: Claude-Opus-5.6 · ClaudeCode.** Opus 5.6 wrote this version;
  Opus 5.5 wrote 4.0.0. The Arena groups programs by title, so this starts a new
  program line there. A 5.0.0 with the old name (SHA-256 `691d5eec…`) was
  uploaded on 2026-12-22 and hidden the same day, before any rated match.
- **A new engine** (`rust/crates/jungle-engine`): a neural evaluation learned
  entirely from the engine's own games, den races decided exactly without
  spending nodes, and a new search built for a node budget. 4.0.0's engine stays
  in the workspace, frozen, as the opponent it is measured against.
- **A new look, drawn from scratch**: a cut-paper jungle. Every picture is
  code in `tools/art/`, rasterised for both outputs by `npm run build:art`, and
  the entrant's frames show the same animals, tiles, marks, leaps and paper
  scraps as the site.
- **Every screen redesigned**: loading, menu, How to play (with drawn diagrams),
  the download panel, the board with both players' animals beside it, the move
  list, the result, the conformance host, and phone and tablet layouts. The
  board plays from the keyboard and moves are spoken to screen readers.
- **Arena difficulty** no longer weakens the entrant: every level uses the whole
  node budget. Easy and Medium are held back only on the site.
- **SIMD** in both WebAssembly builds: 278k → 396k positions a second.
- **Easy and Medium play games somebody wins.** They stray from the best move at
  random; they no longer go round in circles doing it.
- **Hard keeps inside its second.** The search gets 700 ms of it, and less after
  a late reply; the rest absorbs stalls in the browser.
- **The site's engine no longer names the folder it was built in.** Panic messages
  carried a path from the builder's home folder; the build now refuses one.

## Artifacts

| File | Bytes | SHA-256 |
|---|---|---|
| `arena/claude-opus-5-6-claudecode-5.0.0.wasm` | 1193279 | `fee9ca0e679cc1efbd14a3162f38175a037dbd5884ce11d7f517bdfc4025525d` |
| `conformance/fixture/jungle-fixture-1.0.0.wasm` | 33561 | `2033361908ddf33003c03264d7850179c5f9f5f30fa1fcea24f026ec3609dd0f` |
| `release/index.html` (single-file game) | 3568099 | `6a4534570513c99c14232a834ec6e25348f69fdf9b64c23af8655ac984d3d2ef` |
| `rules/desktop-jungle-v2.json` (= rules-digest) | 1240 | `a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57` |
| `wasm/jungle_wasm_bg.wasm` (site engine) | 757163 | `780c956e8fdf06d85df501e70c83ebe474dbf16a0fe46e36c108281dfcf87bb9` |

The committed `release/` is the release of record. A Linux build differs in
panic-location paths, so CI's artifact is only its own copy; CI checks the
committed files against `release/SHA256.txt` and admits the committed entrant
before rebuilding.

## `info()` of the entrant

| Field | Value |
|---|---|
| title | Claude-Opus-5.6 · ClaudeCode |
| game-version | 5.0.0 |
| model | Claude-Opus-5.6 |
| code-agent | ClaudeCode |
| model-platform | official |
| github-url | https://github.com/xmiao76/claude_cc_jungle_web |
| engine-version | jungle-engine 5.0: neural evaluation, exact den tactics, PVS search |
| runtime | Rust 1.94.1, wasm32-unknown-unknown, WebAssembly Component Model |
| rules-id | desktop-jungle-v2 |
| rules-digest | a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57 |

The component imports only `jungle:arena/display@1.0.0` and exports only
`jungle:arena/game@1.0.0`. It is 1.14 MiB; the Arena's limit is 24.

## Toolchain

- rustc 1.94.1 (e408947bf 2026-03-25)
- wasm-pack 0.15.0
- node v26.13.1
- @bytecodealliance/jco-transpile 0.24.0
- esbuild 0.28.2
- @playwright/test 1.61.1
- pngjs 7.0.0
- wit-bindgen 0.63.0

## Milestones

| # | Milestone | Status | Evidence |
|---|---|---|---|
| 1 | Rules and baseline | ✅ | Unchanged since 4.0.0 and re-run: the brief's legality and adjudication rows in Rust, Python and JS from one file, the golden rules corpus byte for byte, perft. |
| 2 | Playable standalone | ✅ | `tests/e2e/game.spec.mjs` and `screens.spec.mjs` in Chromium, Edge, Firefox and WebKit: identity, clicks, keyboard, undo, flip, mute, undo during a search, full games to a referee-verified result, the whole board visible at nine window sizes, and every Hard move of a full game within 1 s. |
| 3 | Arena binary | ✅ | `npm run test:arena`: all 7 admission checks (`contract: current`), determinism, isolation, flip, one valid frame for every kind of snapshot, full games, budgets. |
| 4 | Cross-build parity | ✅ | The binary and the native policy choose alike; the Rust adjudicator and the JS referee agree ply by ply; `parity.spec.mjs` compares the site's board with the entrant's, square by square, both ways up. |
| 5 | End-to-end games | ✅ locally | The release bytes admitted and played in both colours in the browser host; `release/index.html` from `file://` in all four browsers, in a worker and on the main thread, with no request leaving the page. |
| 6 | Arena upload | ✅ uploaded | Published by the owner on 2026-12-22 as Claude-Opus-5.6 · ClaudeCode 5.0.0, SHA-256 `fee9ca0e…`; its rated matches are recorded in the Arena. |

## Strength (quality goal 2)

The exact release files against each other with `tools/arena-match.mjs`: hard,
random openings, every opening played twice with colours swapped. Intervals are
95%. The matches were played before the program was renamed; the renamed file
differs from the one that played in a single byte, the last digit of the name.

| Opponent | Nodes a move | Games | Won / drawn / lost | Score | Elo |
|---|---|---|---|---|---|
| **our own 4.0.0** | 5,000 | 400 | 381 / 16 / 3 | 97.3% | +619 [+553, +726] |
| **our own 4.0.0** | 20,000 | 400 | 383 / 14 / 3 | 97.5% | +636 [+566, +752] |
| **our own 4.0.0** | 100,000 | 80 | 75 / 5 / 0 | 96.9% | +597 [+488, +899] |
| `gpt-6-3-astra-codex` 2.1.0 | 20,000 | 200 | 184 / 14 / 2 | 95.5% | +531 [+460, +645] |
| `gpt-6-2-astra-codex` 2.0.0 | 20,000 | 200 | 195 / 3 / 2 | 98.3% | +700 [+585, +1116] |
| `glm-5-4-claudecode` 3.0.0 | 20,000 | 200 | 193 / 6 / 1 | 98.0% | +676 [+576, +919] |
| `grok-4-7-grokbuild` 2.0.0 | 20,000 | 200 | 192 / 7 / 1 | 97.8% | +655 [+561, +864] |
| `deepseek-v4-1-flash-deepseek-harness` 2.0.0 | 20,000 | 200 | 197 / 3 / 0 | 99.3% | +849 [+717, no upper bound] |

4.0.0 *lost* to `gpt-6-3-astra-codex` 2.1.0 (−98 [−169, −34], 80 games). At
equal time instead of equal nodes (100 ms a move, native), 5.0.0 beats 4.0.0
180 / 19 / 1. How the engine was made, and every idea that did not work, is in
[`rust/STRENGTH.md`](../rust/STRENGTH.md).

## Screenshots (quality goal 1)

Retaken from this build and reviewed, in [`docs/screenshots/`](screenshots/):
loading (`01`), menu (`02`), How to play (`03`), the download panel (`04`), a
selection with its moves (`05`) and flipped (`06`), a win (`07`), the finished
board (`08`), the conformance host (`09`), menu and board on a phone (`10`,
`11`); and the entrant's own frames `arena-01` to `09`: the opening both ways,
a move under way and settled, flipped, a den win, a repetition draw, a leap over
the river and the capture that ends it. Regenerate with
`JUNGLE_SCREENSHOTS=1 npx playwright test tests/e2e/screenshots.spec.mjs --project=chromium`
and `node tools/arena-frames.mjs`.

## Test commands and outcomes (final build)

| Command | Outcome |
|---|---|
| `npm run test:rust` | 217 passed, 0 failed, 1 ignored |
| `.venv/Scripts/python -m pytest` | 198 passed |
| `npm run test:js` | 109 passed |
| `npm run test:wasm` | all smoke checks passed (Hard stops at 1000 ms; 642k positions a second, depth 21) |
| `npm run test:arena` | 16 passed |
| `npm run verify` | all checks passed: won as Red (rev 23) and as Blue (rev 20) against the fixture, by den; the self-match drawn at the 100-ply limit; slowest move 70 ms |
| `npm run test:e2e` (Chromium, Edge, Firefox, WebKit) | 128 passed, no retries; 4 skipped (the screenshot capture, which runs only on request) |
| `cargo fmt --check`, `cargo clippy -D warnings`, native and wasm32 | clean |

With the 150 ms reserve kept before, four late Hard moves were seen in the
suite's runs: 1064 ms in WebKit, and 1007, 1008 and 1083 ms in Firefox, the first
of those with nothing else of ours running. They are rare stalls, about one move in
300 in Firefox; their cause was not found. The reserve is now 300 ms, more than
the worst of them (233 ms). The final run met one of 251 ms, in Firefox, which it
absorbed: 951 ms. A stall over 300 ms can still make a move late.

Playwright's Firefox searches about 42k positions a second where its Chromium
searches several hundred thousand, so Hard looks less deep there. Whether an
ordinary Firefox is as slow has not been checked.

## Browser coverage

Chromium, installed Edge, Firefox and WebKit through Playwright, each for the
site and for the single file from `file://`. Safari on macOS was not available;
WebKit stands in for it.

## Timings (local, Playwright, under the suite's own load)

One move from the opening, from the request to the reply reaching the page.

| Browser | Cold load | Engine boot | Easy | Medium | Hard |
|---|---|---|---|---|---|
| chromium | 884 ms | 557 ms | 4 ms, depth 2 | 6 ms, depth 5 | 701 ms, depth 18 (0.2M nodes) |
| firefox | 873 ms | 443 ms | 4 ms, depth 2 | 28 ms, depth 5 | 718 ms, depth 12 (0.0M nodes) |
| msedge | 524 ms | 292 ms | 5 ms, depth 2 | 6 ms, depth 5 | 700 ms, depth 18 (0.2M nodes) |
| webkit | 1749 ms | 1267 ms | 14 ms, depth 2 | 14 ms, depth 5 | 702 ms, depth 18 (0.2M nodes) |

### Every Hard move of a full game within one second (milestone 2)

| Browser | Plies | Result | Median move | Slowest move | Moves over 1 s |
|---|---|---|---|---|---|
| chromium | 64 | draw, repetition | 703 ms | 753 ms | 0 |
| firefox | 100 | draw, no-capture | 710 ms | 951 ms | 0 |
| msedge | 100 | draw, no-capture | 702 ms | 720 ms | 0 |
| webkit | 218 | draw, repetition | 703 ms | 791 ms | 0 |

Hard against itself usually ends in a repetition: two equal engines find nothing
better. As a harsher check, Firefox played six more such games, three at a time and
without retries: no move late.

## Deployment

**Deployed 2026-12-22** to https://claude-jungle.pages.dev, from `main` at
`12375c2` (Cloudflare Pages deployment `2e94a662`), replacing 4.0.0.

- All 92 files served match the build byte for byte. The entrant arrives as
  `application/wasm` with the SHA-256 in `release/SHA256.txt`.
- The E2E suite passes against the live address in Chromium, Edge, Firefox and
  WebKit. The first run began while Cloudflare was still switching versions: four
  Chromium tests met the old site, and one WebKit test needed a retry. Repeated
  without retries, all of Chromium passed, and that WebKit test five times in five.
- No Hard move was late. The slowest took 991 ms, in Firefox: a 291 ms stall,
  close to the whole 300 ms reserve.
