# CLAUDE.md

Guidance for Claude Code when working in this repository.

## Project Overview

**Jungle (Dou Shou Qi)** with two release outputs from one Rust engine
(requirements: [`jungle_prompt.md`](jungle_prompt.md)). In the Arena this
program is **Claude-Opus-5.6 · ClaudeCode** (see *Identity* below):

1. **The standalone site** — vanilla JS + Canvas, the engine as a wasm-bindgen
   module in a Web Worker. Deployed to Cloudflare Pages (`public/` is the site
   root — nothing outside it is deployed).
2. **The Arena entrant** — `release/claude-opus-5-6-claudecode-<version>.wasm`
   (built into `public/arena/`), one WebAssembly **Component** implementing
   `jungle:arena/competitor@1.0.0`
   ([`wit/jungle.wit`](wit/jungle.wit)): it imports only `display.present`,
   exports `game`, and carries its own strategy, renderer and art. It is
   uploaded to the Jungle Arena (`https://jungle-leaderboard.pages.dev/arena/`)
   and played locally in the conformance host (`public/conformance/`).

Rules are the Arena's **`desktop-jungle-v2`** profile
([`rules/desktop-jungle-v2.json`](rules/desktop-jungle-v2.json), SHA-256
`a457bbc0…fdc57`): v1 plus the **threefold repetition draw**. Sides are **red**
(bottom, den 59, moves first by default) and **blue** (top, den 3). Squares are
`row * 7 + col`.

Both outputs are committed in `release/` — the entrant, `index.html` (the whole
game in one file) and `SHA256.txt` — so a clone can play and upload without
building; `npm run release` regenerates them and the README's release block.

There are **two engines here on purpose**: the Rust one in `rust/` plays, and the
Python one in `engine-python/` is the oracle it is verified against. A third,
independent rules implementation — the JavaScript referee in
`public/conformance/lib/referee.mjs` — owns the position in the conformance host.
Read [`rust/VENDORED.md`](rust/VENDORED.md) before changing any of them.

## Commands

| Task | Command |
|------|---------|
| **Local test, one step** (build if needed → `release/` → verify → open game + host) | `npm start` (Windows: double-click `test-local.cmd`; flags `--rebuild`, `--no-verify`, `--no-open`) |
| Final files into `release/`: the entrant `.wasm`, `index.html`, `SHA256.txt`, and the README's release block | `npm run release` (builds first; `-- --no-build` to just assemble) |
| Only the one-file game (`release/index.html`, double-click to play) | `npm run build:single` (after a build) |
| Verify the release file (admission, determinism, 3 full matches) | `npm run verify` (`-- path.wasm` for any entrant) |
| Build **everything** (site engine, Arena entrant, fixture, host bundle, CLI) | `npm run build` (needs `wasm-pack`; Rust is pinned by `rust/rust-toolchain.toml`) |
| Build only the site engine / only the Arena outputs | `npm run build:wasm` / `npm run build:arena` |
| Dev server | `npm run dev` → http://localhost:8788 (game), http://localhost:8788/conformance/ (host); also serves `release/` at `/release/` (local only, never deployed) |
| Admission checklist on any entrant | `node tools/admission.mjs release/claude-opus-5-6-claudecode-5.0.0.wasm` |
| Strength, component vs component (e.g. release vs the previous one) | `node tools/arena-match.mjs --a release/<new>.wasm --b <old>.wasm --pairs 100 --nodes 20000` |
| Rust tests | `npm run test:rust` |
| Python tests | `.venv/Scripts/python -m pytest` |
| JS unit tests (referee vs corpus, controller, client) | `npm run test:js` |
| Site engine smoke test + bench | `npm run test:wasm` |
| Arena entrant tests (needs `npm run build`) | `npm run test:arena` |
| E2E (Playwright: chromium, firefox, webkit, msedge if installed) | `npm run test:e2e` (`--project=chromium` to narrow) |
| Regenerate the golden rules corpus | `PYTHONPATH="engine-python;." .venv/Scripts/python -m tools.golden` |
| Build the strength lab (native; `RUSTFLAGS=-Ctarget-cpu=native` for speed) | `cd rust && cargo build --profile lab -p jungle-lab` → `target/lab/jungle-lab` |
| A/B match: search parameters, networks, or against 4.0.0 | `jungle-lab match --a new:rfp_margin=90 --b new --nodes 20000 --pairs 1000 [--sprt 0:5]`; engines are `new`, `new@file.jnn`, `new@hce`, `v4` |
| Engine bench | `jungle-lab bench new 1000000` |
| Training games / network / tuned parameters | `jungle-lab datagen`, `jungle-lab train`, `jungle-lab spsa` (options in `rust/crates/jungle-lab/src/main.rs`) |
| Redraw every picture and the display font | `npm run build:art` (sources in `tools/art/`; the build checks they match) |
| Deploy | `npm run deploy` (runs `npm run build`, then needs `wrangler login`) |

## Architecture

- `rust/` — the workspace.
  - Vendored rules (from the desktop repo): `jungle-core` (rules, bitboards,
    movegen, perft). `jungle-eval` and `jungle-search` are the 4.0.0 engine:
    **frozen, not shipped**, kept as the lab's opponent `v4`. `jungle-cli` has
    perft, that engine's bench and match runner, and `choose`/`walk` for the
    parity tests (those use the shipped policy).
  - **The engine that plays: `jungle-engine`.** `search/` (`mod.rs` iterative
    deepening and the root, `tree.rs` the tree and quiescence, `picker.rs`),
    `tactics.rs` (den races decided exactly), `nnue.rs` (network format,
    incremental accumulators, inference), `see.rs`, `tt.rs`, `history.rs`,
    `params.rs` (every constant, by name). `jungle-lab` (never shipped) makes
    its training data, trains it, tunes it and plays its matches.
  - The network is `rust/crates/jungle-game/net/jungle.jnn`, compiled in by
    `jungle-game/src/brain.rs`, the only place a shipped searcher is made.
  - Authored here: `jungle-game` (host-agnostic game layer: `side.rs` — the
    **only** red/blue ↔ engine-colour mapping; `wire.rs` — the WIT types as
    plain Rust, with snapshot validation; `adjudicate.rs`; `policy.rs` — the
    Arena `choose-move`; `metadata.rs` — **the one identity module**: model,
    code agent, model platform, the title composer, rules id/digest via
    `build.rs`),
    `jungle-render` (448×576 RGBA software renderer; `build.rs` bakes the
    art from its own `art/` folder, packed, and glyphs of both fonts), `jungle-arena`
    (the component: `lib.rs` is bindings only, logic in `adapter.rs`),
    `jungle-fixture` (the conformance opponent), `jungle-wasm` (the site's
    wasm-bindgen bridge; logic in `session.rs`).
- **Keep logic out of `lib.rs`** in `jungle-wasm` and `jungle-arena`: anything
  that drifts there becomes untestable outside a browser.
- The vendored engine still names colours `Color::Blue` (bottom = wire **red**)
  and `Color::Black` (top = wire **blue**). They share the numbers 0/1 with
  opposite names, so never cast; go through `jungle_game::Side`.
- `clock.rs` in `jungle-engine` (and `jungle-search`) — `std::time::Instant` compiles for
  `wasm32-unknown-unknown` and *panics at runtime*. The site gets `Date.now()`
  via the `js-clock` feature (enabled only by `jungle-wasm`); the component has
  **no clock** and bounds search with `Limits::nodes`. Build the
  component per package (`-p jungle-arena`) so features never unify.
- Both wasm builds use SIMD (`rust/.cargo/config.toml`, +43% speed). A build
  that sets its own rustflags must name `+simd128` again;
  `tools/lib/wasm-build.mjs` does, for both builds. It also remaps the source
  paths in panic messages, and the build fails if an output names the builder's
  home folder.
- `tools/package-component.mjs` — core module → `componentNew` (jco-transpile
  0.24.0, the Arena's own transpiler) → admission → `public/arena/` (wasm,
  `.sha256`, `manifest.json`, WITs, host types). Rejects any core import other
  than `display.present` (rustc links with `--allow-undefined`), and names the
  entrant from its own `info()` (`tools/lib/identity.mjs`).
- `tools/release.mjs` — `public/arena/` + `tools/build-single.mjs` →
  `release/` (entrant, `index.html`, `SHA256.txt`, manifest, WIT, types,
  README) and the `<!-- release:begin/end -->` block of `README.md`.
- `public/conformance/` — browser host: `lib/referee.mjs`, `lib/admission.mjs`,
  `lib/entrant.mjs`, `lib/match.mjs` (shared with the Node tests), one Worker
  per seat (`seat-worker.mjs`), jco bundled by `tools/build-conformance.mjs`.
- `public/js/resources.js` — every asset path, fetch and the engine worker go
  through it. `tools/build-single.mjs` swaps it for
  `tools/single/resources-embedded.js` to inline the whole game, wasm, art,
  font, sounds and Arena entrant included, into one HTML file that runs from
  `file://`. Never name a served path anywhere else in `public/js`, or the
  single file breaks (its E2E test checks that no request leaves the page).
  There the engine runs in a Worker from a blob of its inlined source; if the
  browser refuses that worker (or it never answers) the same source runs on
  the main thread behind a worker-shaped handle (`?engine=main-thread` forces
  it; `engineMode()` and the menu's Runtime line say which).
- `public/js/` — `game-controller.js` (DOM-free state machine, unit-tested),
  `main.js` (DOM glue), `worker-client.js` (restartable: undo or a new game
  during a search terminates the worker and replays), `engine-worker.js`,
  `board-renderer.js` (with `board-marks.js`, `board-effects.js`),
  `board-input.js` (mouse and keyboard), `panel.js` (players, status, move
  list, result), `diagrams.js` (How to play), `assets.js`, `coords.js`,
  `arena-download.js`, `audio.js`.
- **The look is one design in two renderers**: cut paper, drawn as code in
  `tools/art/` and rasterised by `npm run build:art` for the site (webp) and
  for the entrant (png at 64 px a square). `board-renderer.js` and
  `jungle-render` place it with the same geometry; `tests/e2e/parity.spec.mjs`
  compares their boards square by square. Change the two together.

## Key invariants

- **The three instruments must stay green.** Frozen perft counts, the
  10,000-position golden rules corpus, and the golden evaluation corpus. If a rule
  changes, *both* engines change and `python -m tools.golden` regenerates the
  positions corpus — which must then reproduce byte-for-byte. It does **not**
  rewrite `evals.txt.gz` unless asked (`--evals`): that one is upstream data.
- **The brief's conformance cases** live once, in
  `tests/fixtures/desktop-jungle-v2-cases.json` (adjudication rows are move
  *sequences*: the repetition rows need eight plies), and Rust, Python and the
  JS referee all read that file. Edit only to track the brief.
- **Repetition is a game rule, not a position property.** A position is the 63
  squares plus the side to move; its third occurrence in the game draws
  (`repetition`), checked after immobilization and before no-capture.
  `Position::is_terminal()`/`winner()` (Rust) and `GameState.is_terminal()`
  (Python) stay positional, so the golden corpus (no history) is unchanged;
  `jungle_game::outcome`, the site session, `web_api`, the JS referee and the
  CLI match runner adjudicate it from history. Only the plies since the last
  capture can repeat, so each implementation looks back no further:
  `Snapshot::position()` rebuilds those keys by walking the board back through
  the quiet plies (no replay from the opening, so synthetic starts work), the JS
  referee walks boards, Python counts `_hash_history`. Three mechanisms, one
  case file. `choose-move` decisions on real games are pinned
  (`jungle-game/tests/choose_baseline.rs`).
- The site's bridge protocol (v3: red/blue, `{side, reason}`) is a contract with
  the UI and the tests. It is asserted twice: `tests/python/test_web_api.py` and
  `rust/crates/jungle-wasm/tests/bridge.rs`. Change both, or neither.
- The Arena contract is `wit/jungle.wit`, verbatim from the brief (10-field
  `metadata`, with `model-platform`). The release must import only
  `jungle:arena/display@1.0.0` and export only `jungle:arena/game@1.0.0`;
  `npm run test:arena` and `tools/admission.mjs` enforce all seven admission
  checks. Like the Arena, admission also accepts the legacy 9-field record
  (`wit/legacy/jungle-9-field.wit`, which wit-bindgen never reads); the world
  text is identical, so the expanded types decide, and the report names the
  contract. Our own build, `verify` and tests require `current`.
- `choose-move` is a pure function of (snapshot, legal list, budget, level,
  seed): the policy resets its tables every call, its RNG is seeded from the
  seed and the position, and rendering never touches it. Tests pin determinism
  across fresh instances, second instances and interleaved renders.
- **Identity.** `metadata.rs` holds model `Claude-Opus-5.6`, code agent
  `ClaudeCode`, model platform `official` (agreed with the user; 4.0.0 and
  earlier were `Claude-Opus-5.5`, and stay so in the match records). The title is
  *composed*: `<model> · <code-agent>`, plus ` · <platform>` unless the platform
  is empty or `official` — never hand-typed, never the version. The Arena groups
  by title, so changing an identity value starts a new program line. The release
  filename is the slug rule on the same parts (`tools/lib/identity.mjs`, tested
  on the brief's examples). Bump the version in `rust/Cargo.toml` *and*
  `package.json` (the build checks they agree).
- **Release of record = the committed `release/`**, built on one machine and
  deployed from it (builds are byte-reproducible on one platform; Windows and
  Linux differ). `.gitattributes` keeps `release/**` byte-exact; CI checks it
  against `SHA256.txt` before rebuilding its own copy.
- `info().github-url` is required (admission #6): `repository` in
  `rust/Cargo.toml` `[workspace.package]`, read via `CARGO_PKG_REPOSITORY`;
  `package.json` `repository.url` must match (the build checks). The accepted
  shape is the Arena's own pattern, `https://github.com/<owner>/<repo>`, kept
  once in `public/js/github-url.js` (and as `is_github_repo_url` in Rust).
- **Levels.** Only the site's Easy and Medium are held back (`Level::depth_limit`
  2 and 5, `Level::whim`), in `jungle-wasm/src/session.rs`, where
  `Session::temper` keeps their games from going round in circles. The Arena policy
  ignores the level: every level uses the whole node budget, because the Arena
  judges strength and its default level is Medium.
- After changing the network or any search constant, regenerate the pinned
  decisions: `JUNGLE_WRITE_CHOOSE_BASELINE=1 cargo test --release -p jungle-game
  --test choose_baseline`.
- **AI thinking time (standalone only): one second per move at every level**,
  measured from the controller's request (`MOVE_TIME_LIMIT_MS`,
  `REPLY_RESERVE_MS` in `game-controller.js`, more after late replies: see
  `_replyReserve` → a wall-clock `deadline` → the
  worker → `ai_move(ms)`, capped at 1000 in `session.rs`). Hard sets
  `Limits::full_movetime` and spends all of its budget (the second less the
  300 ms reserve) unless the move is forced or a mate is proven. The reserve
  covers rare 130–230 ms browser stalls; 100 and 150 were both missed. Nothing may sit between the request and the reply; the E2E
  suite checks every Hard move of a full game arrives within 1 s.
- Eval symmetry: `evaluate(BLUE) == -evaluate(BLACK)` (pinned on both sides).
- Fixed-depth signature tests in `tests/python/test_strength.py` pin the *Python*
  engine's behavior byte-for-byte; if one fails, a change leaked outside its flag.
- The flip option must never mutate game state — mapping only (square `i` is
  drawn at cell `62 - i`).
- **The trap rule (v3.0, `desktop-jungle-v1`, kept by v2)**: a piece on an *enemy* trap has
  rank 0 on both sides of a capture — any enemy takes it, and it cannot take an
  untrapped piece as it leaves. Friendly traps do nothing. This reversed the
  pre-v3 defence-only rule; see `rust/VENDORED.md`.
- Terminal order: den, elimination, immobilization, repetition (third
  occurrence), then the 100-ply no-capture draw. In the search, a
  repeat below the root already scores as a draw, and a true third occurrence
  ends the game there, ahead of any den verdict (`Repeat` in
  `jungle-engine/src/search/mod.rs`).
- Art is never edited as pictures: change `tools/art/`, then `npm run
  build:art`. The build fails if the pictures are older than their sources
  (`tools/build-art.mjs --check`).

## Measure, do not assume

The most important convention inherited from the desktop project. Plausible ideas
lost strength there more often than they gained it: a Rat-premium value table
(-44 Elo), BFS true-distance-to-den (-70), a *corrected* jump-readiness test
(-98), and static hanging-piece detection (-255, decisive) were all implemented
and all measured worse than their absence.

Make every search change a `Params` entry (or keep the old binary aside), run
`jungle-lab match`, and record the result in `rust/STRENGTH.md` whether it passed
or failed. Prefer `--nodes` (deterministic, reproducible, and the Arena's own
limit); a pure speedup measures as exactly zero there, so price those with
`jungle-lab bench` instead and say which you used.

**Use enough games.** This repo has already produced the cautionary example:
`use_see_prune` read +15 Elo over 600 games and +6 [−4, +16] over 2000. Two
thousand games take about six minutes on eight threads. There is no reason to
decide on six hundred.

## Known headroom

All measured in `rust/STRENGTH.md`, *5.0*:

- **More self-play rounds pay less each time**: +178, +72, +63, +20 Elo. Another
  round of the same recipe is worth little; more data per round or deeper labels
  have not been tried.
- **Tuning found nothing**: 31 constants by SPSA (−2 [−5, +1]), contempt (+5
  [−2, +11]), a network twice as wide (−3 [−20, +13]).
- **Self-matches have become blunt.** Close versions of this engine draw eight
  or more games in ten. To resolve a small gain, use more pairs or openings that
  start unbalanced, and check against other entrants too.
- The site's Hard level searches on one thread. More would need
  cross-origin isolation, which `file://` cannot give the single-file game.

## Testing notes

- pytest pythonpath is `engine-python` + repo root (see `pyproject.toml`).
- `test_corpus_regenerates_byte_for_byte` is marked `slow` (~14 s); deselect with
  `-m 'not slow'`.
- `npm run test:arena` and the conformance E2E need `npm run build` first (they
  load the exact release file from `public/arena/`).
- E2E is hermetic (no CDN). First run: `npx playwright install chromium firefox
  webkit`. Firefox on Windows needs the Visual C++ runtime (`msvcp140_1.dll`).
- Release builds reproduce byte for byte on one platform. Windows and Linux
  builds differ (panic-location path separators): the committed `release/` is
  the release of record, CI's artifact is only its own Linux build.
- CI: `rust` (fmt on the crates authored here, clippy incl. wasm32, tests, both
  wasm builds), `python` (the oracle), `web` (`npm run build`, admission, JS,
  smoke, arena, E2E on three engines; uploads the entrant as an artifact).
