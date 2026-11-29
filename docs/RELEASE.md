# Release 4.0.0 — evidence

The record `jungle_prompt.md`'s milestones ask for: artifacts, hashes,
toolchain, test commands and outcomes, browser coverage, the strength report,
the screenshots, and the status of the deployment and Arena steps. Artifact
facts come from the build outputs (`node tools/release-notes.mjs`).

**Date:** 2026-11-28 · **Branch:** `Arena-webassembly` · **Built on:** Windows 10, local

## What changed since 3.1.0

The brief was revised. 4.0.0 implements the revision:

- **Rules `desktop-jungle-v2`.** v1 plus a **threefold repetition draw**: the
  committed move that makes a position (the 63 squares and the side to move,
  counted over the whole game, the start included) occur for the third time
  draws, reason `repetition`, checked after immobilization and before the
  100-ply no-capture limit. `rules/desktop-jungle-v2.json` replaces v1 (digest
  `a457bbc0…fdc57`). All three rules implementations adjudicate it: Rust
  (`jungle_game::outcome`, from the position's key history), Python
  (`GameState.repetition_count`) and the JS referee (board walk). The search
  knows the game's positions since the last capture, rebuilt from the snapshot
  history, and the CLI match runner now adjudicates the draw too.
- **Identity.** One constants module (`rust/crates/jungle-game/src/metadata.rs`)
  feeds `info()`, the menu, the release filename and the README: model
  `Claude-Opus-5.5`, code agent `ClaudeCode`, model platform `official` (agreed
  with the user), github-url unchanged. The title is composed from them —
  `Claude-Opus-5.5 · ClaudeCode` — instead of the fixed "Claude Jungle", and the
  WIT `metadata` record gained `model-platform` (10 fields).
- **Release layout.** `release/claude-opus-5-5-claudecode-4.0.0.wasm`,
  `release/index.html` and `release/SHA256.txt`, committed; the README records
  both hashes. The single file runs its engine in a Worker from inlined source
  and falls back to the main thread where a browser refuses that worker.
- **Admission** checks the new field (it may be empty) and, like the Arena,
  still admits legacy 9-field binaries; it reports which contract matched.

## Artifacts

| File | Bytes | SHA-256 |
|---|---|---|
| `release/claude-opus-5-5-claudecode-4.0.0.wasm` (Arena entrant) | 393,096 | `4e41fead7914d473eebe6c8864713d488425667c17c7d2f896ad21935f326630` |
| `release/index.html` (the game in one file) | 887,560 | `e1591690dd8c8b8bd0ad3ed9ed4dc9f302bb746db44f96b0d8fd3353cb597c03` |
| `conformance/fixture/jungle-fixture-1.0.0.wasm` | 33,937 | `31f650d246cdb44a41b605a6b1b23a4df287f359a6670a1dbd176b5e3a0a74b9` |
| `rules/desktop-jungle-v2.json` (= `rules-digest`) | 1240 | `a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57` |
| `wasm/jungle_wasm_bg.wasm` (site engine) | 104,486 | `1b4c51fffcde1ffacbaf82949ee2c33bf9f912e07e6f4d35c05de172d7dfee39` |

The committed `release/` is the release of record. Two consecutive
`npm run release` runs on this machine produce byte-identical files (checked:
the manifest no longer embeds admission timings, which used to make
`index.html` differ). A Linux build differs in panic-location paths, so CI's
artifact is only its own copy; CI checks the committed files against
`release/SHA256.txt` and admits the committed entrant before rebuilding.

## `info()` of the entrant

| Field | Value |
|---|---|
| title | Claude-Opus-5.5 · ClaudeCode |
| game-version | 4.0.0 |
| model | Claude-Opus-5.5 |
| code-agent | ClaudeCode |
| model-platform | official |
| github-url | https://github.com/xmiao76/claude_cc_jungle_web |
| engine-version | jungle-search 4.0: alpha-beta PVS with quiescence, threefold-aware |
| runtime | Rust 1.94.1, wasm32-unknown-unknown, WebAssembly Component Model |
| rules-id | desktop-jungle-v2 |
| rules-digest | a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57 |

WIT world (`wasm-tools component wit`): exactly
`import jungle:arena/display@1.0.0; export jungle:arena/game@1.0.0;`, with
`model-platform: string` in `record metadata`.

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
| 1 | Rules and baseline | ✅ | `rules/desktop-jungle-v2.json` hashes to the digest (`jungle-game/build.rs` fails the build otherwise). The brief's 23 legality rows, 9 adjudication rows (3 of them eight-ply repetition sequences) and opening handshake pass in Rust, Python and JS from `tests/fixtures/desktop-jungle-v2-cases.json`. The golden corpus reproduces byte for byte (repetition is game-level, so the positional corpus is unchanged); perft unchanged. |
| 2 | Playable standalone | ✅ | `tests/e2e/game.spec.mjs` in Chromium, Firefox, WebKit and Edge: identity (title, model, code agent, platform, version, engine, runtime, GitHub link), clicks, undo, flip, mute, undo during a search, a scripted game to a referee-verified result (repetition accepted), a full AI-vs-AI game, and every Hard move of a full game within 1 s. Unit tests: `describeResult` for both draws, controller, client, coords. Screenshots below. |
| 3 | Arena binary | ✅ | `npm run test:arena`: all 7 admission checks with `contract: current`; the legacy 9-field contract passes #4 and is reported as legacy; `info()` = manifest, title and filename by the brief's rules; determinism, isolation, flip; jump/capture/den/no-capture/**repetition**/immobilization/forfeit/seek snapshots each one valid frame; full games; budgets. Strength report below. |
| 4 | Cross-build parity | ✅ | Binary = native policy (`jungle choose`) on 24 queries; Rust adjudicator = JS referee ply by ply over 40 seeded games and 40 more steered into repetitions (`jungle walk --repeat-bias 20`, which ends 14 of them by repetition); 987 `choose-move` decisions pinned against 3.1.0. `parity.spec.mjs`: canvas and component frames agree, both orientations. |
| 5 | End-to-end games | ✅ locally and against the published site | `conformance.spec.mjs`: the release bytes, hash-checked, admitted and played against the fixture in both colours in the browser host. `single-file.spec.mjs`: `release/index.html` from `file://` in all four browsers — worker mode (all four ran the worker; none needed the fallback) and the forced main-thread fallback — each to a referee-verified result, no request leaving the page, and the downloaded `.wasm` byte-identical to `release/` (SHA-256 as in `SHA256.txt`). Against the deployed site (https://claude-jungle.pages.dev): the same suite in all four browsers, the conformance host on the deployed entrant in both colours, the download's hash equal to `release/SHA256.txt` — see *Deployment*. |
| 6 | Arena upload | ⏳ pending your go-ahead | Upload `release/claude-opus-5-5-claudecode-4.0.0.wasm` at https://jungle-leaderboard.pages.dev/arena/upload/, play each seat and a self-match, reopen the replay, record the outcomes here. |

## Strength (quality goal 2)

Full detail in [`rust/STRENGTH.md`](../rust/STRENGTH.md) (v4.0 section).

| Measurement | Budget | Games | Result |
|---|---|---|---|
| `jungle match`, shipped tuning vs all-heuristics-off (sanity, v2 rules) | 8k nodes | 400 | 66.5%, **+119 [+91, +149]** |
| `use_search_repetition` (Python's search-repetition rule) vs default | 25k nodes | 2000 | 50.2%, +2 [−8, +11] — not shipped |
| **4.0.0 vs 3.1.0**, release binaries, `tools/arena-match.mjs`, hard | 5k nodes | 400 (200 pairs) | 156/88/156, 50.0%, 0 [0, 0] — every pair split |
| **4.0.0 vs 3.1.0**, release binaries, `tools/arena-match.mjs`, hard | 20k nodes | 200 (100 pairs) | 47/106/47, 50.0%, 0 [0, 0] — every pair split |

The two releases choose the same move in every real position (pinned), so
they play the same games and split every colour-swapped pair. 4.0.0 is a rules,
identity and release-format release, not a strength one; the one search change
it tried measured as zero and stays off. 3.1.0 reports `desktop-jungle-v1` and
is no longer admitted by the Arena.

## Screenshots (quality goal 1)

Reviewed for this release, in [`docs/screenshots/`](screenshots/):
loading (`01`), menu with identity (`02`), How to play with the draws
paragraph (`03`), the Download panel with platform, file and SHA-256 (`04`), a
board with a selection and its moves (`05`) and flipped (`06`), the result
overlay (`07`) and the finished board (`08`), the conformance host (`09`), and
the entrant's own frames (`arena-01`…`07`: opening both ways, a move mid-
animation and settled, flipped, a den win and a repetition draw banner).
Regenerate with `JUNGLE_SCREENSHOTS=1 npx playwright test tests/e2e/screenshots.spec.mjs --project=chromium`
and `node tools/arena-frames.mjs`.

## Test commands and outcomes (final run)

| Command | Outcome |
|---|---|
| `npm run test:rust` | 179 passed, 0 failed (incl. conformance rows, the 3.1.0 `choose-move` baseline, the rewind-vs-replay property test, bridge, render) |
| `.venv/Scripts/python -m pytest` | 198 passed (slow byte-for-byte corpus regeneration included; identity mirrors the committed manifest) |
| `npm run test:js` | 86 passed (referee incl. a brute-force repetition count over 300 games, admission, identity, release block, engine handle, strength tool, controller, client) |
| `npm run test:wasm` | all smoke checks passed (Hard stops at 1 s when asked for 5; ~2.2M nps, depth 15 in wasm) |
| `npm run test:arena` | 16 passed (incl. legacy 9-field contract, repetition walks) |
| `npm run verify` | all 7 admission checks (`current` contract), determinism, three full matches (won as Red and as Blue vs the fixture by den at rev 49 and 32; self-play den at rev 113) |
| `npm run test:e2e` (chromium, firefox, webkit, msedge) | 76 passed, 0 failed, 0 flaky (4 skipped: the screenshot capture, which runs only on request); all four browsers ran the single file's engine in a worker, and its forced and automatic main-thread fallbacks passed in each |
| `cargo fmt --check` (authored crates), `cargo clippy --all-targets -D warnings`, wasm32 clippy | clean |

## Browser coverage

| Browser | Engine | Site E2E | Single file from `file://` |
|---|---|---|---|
| Chrome (Playwright Chromium) | Blink | ✅ | ✅ worker; ✅ forced main-thread |
| Edge (installed, `channel: msedge`) | Blink | ✅ | ✅ worker; ✅ forced main-thread |
| Firefox (Playwright) | Gecko | ✅ | ✅ worker; ✅ forced main-thread |
| Safari engine (Playwright WebKit) | WebKit | ✅ | ✅ worker; ✅ forced main-thread |
| Safari (macOS) | WebKit | not available on this machine; covered by the WebKit engine | — |

## Timings (local, Playwright, the final run)

The four browser projects ran concurrently in Playwright's workers on one
machine, so these are figures under load, not best cases.

| Browser | Cold load | Engine boot | Easy | Medium | Hard |
|---|---|---|---|---|---|
| chromium | 382 ms | 141 ms | 3 ms, depth 3 | 6 ms, depth 5 | 900 ms, depth 13 (0.8M nodes) |
| firefox | 795 ms | 457 ms | 9 ms, depth 3 | 22 ms, depth 5 | 908 ms, depth 10 (0.1M nodes) |
| msedge | 407 ms | 153 ms | 4 ms, depth 3 | 6 ms, depth 5 | 901 ms, depth 14 (1.2M nodes) |
| webkit | 735 ms | 350 ms | 15 ms, depth 3 | 15 ms, depth 5 | 915 ms, depth 13 (0.9M nodes) |

Each is one move from the opening, timed on the page from the request to the
reply, with the deadline the game sets (one second less a 100 ms reserve for
the way back). Easy and Medium are depth-limited (3 and 5) and answer at once;
Hard spends its second. Firefox's wasm searched far fewer nodes in this
concurrent run; its move still arrived inside the second.

### Every Hard move of a full game within one second (milestone 2)

`tests/e2e/game.spec.mjs`: a Hard AI-vs-AI game on the real clock, as players
get it (no node budget), every move timed from its request to the reply
reaching the page (`reports/hard-game-<browser>.json`).

| Browser | Plies | Result | Median move | Slowest move | Moves over 1 s |
|---|---|---|---|---|---|
| chromium | 132 | draw, repetition | 902 ms | 937 ms | 0 |
| firefox | 111 | draw, repetition | 909 ms | 987 ms | 0 |
| msedge | 222 | draw, repetition | 900 ms | 907 ms | 0 |
| webkit | 100 | draw, no-capture | 902 ms | 957 ms | 0 |

Three of the four Hard self-play games now end in the new repetition draw:
equal engines settle into a cycle (see the headroom note in
`rust/STRENGTH.md`).

## Deployment

**Deployed 2026-11-28** to Cloudflare Pages, project `claude-jungle`
(production branch `main`), from this machine with `wrangler 4.169.0`:

```
npm run build
npx wrangler@4.169.0 pages deploy public --project-name claude-jungle --branch main \
    --commit-hash f1da78e… --commit-message "4.0.0: …"
```

`--branch main` puts it on production: the project's production branch is
`main`, and this release lives on `Arena-webassembly` (not yet merged), which
without the flag would have made it a preview deployment.

| | |
|---|---|
| Live URL | https://claude-jungle.pages.dev |
| This deployment | https://82b1c973.claude-jungle.pages.dev |
| Source commit | `f1da78e` (`Arena-webassembly`) |
| Files | 71 (54 uploaded, 17 unchanged), plus `_headers` |

Checks after the deploy:

1. The built `public/arena/claude-opus-5-5-claudecode-4.0.0.wasm` and its
   manifest were byte-identical to the committed `release/` before uploading.
2. `https://claude-jungle.pages.dev/arena/claude-opus-5-5-claudecode-4.0.0.wasm`
   is served as `content-type: application/wasm` (so is the site engine,
   `wasm/jungle_wasm_bg.wasm`), and the downloaded bytes hash to
   `4e41fead…6630`, the committed release.
3. The live `arena/manifest.json` reports `Claude-Opus-5.5 · ClaudeCode` 4.0.0,
   platform `official`, rules `desktop-jungle-v2`.
4. `JUNGLE_BASE_URL=https://claude-jungle.pages.dev npm run test:e2e`, all four
   browsers against the live site: **72 passed**, including boot and identity,
   a scripted game to a referee-verified result, a full AI-vs-AI game, the
   menu's hash-verified download, the conformance host admitting the deployed
   entrant and playing it against the fixture in both colours, the
   site/component parity, and every Hard move of a full game within 1 s. The 4
   failures were one test per browser that loads `/release/…`, which only the
   local dev server serves: its skip probe took Pages' `200` + `index.html`
   fallback for the file. The probe now requires `application/wasm`; re-run, it
   skips against the deployment in all four browsers and passes locally.

Live timings (one move from the opening; the four browsers ran concurrently):

| Browser | Cold load | Engine boot | Easy | Medium | Hard |
|---|---|---|---|---|---|
| chromium | 553 ms | 208 ms | 3 ms, depth 3 | 5 ms, depth 5 | 900 ms, depth 14 (1.7M nodes) |
| firefox | 853 ms | 395 ms | 4 ms, depth 3 | 19 ms, depth 5 | 905 ms, depth 10 (0.2M nodes) |
| msedge | 684 ms | 188 ms | 4 ms, depth 3 | 5 ms, depth 5 | 901 ms, depth 14 (1.6M nodes) |
| webkit | 689 ms | 254 ms | 4 ms, depth 3 | 15 ms, depth 5 | 907 ms, depth 14 (1.5M nodes) |

Full Hard AI-vs-AI games on the clock, live: Chromium 198 plies (Blue by den),
Firefox 32 (repetition), Edge 69 (repetition), WebKit 113 (repetition); slowest
moves 924, 937, 903 and 929 ms — none over a second.
