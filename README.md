# Jungle — Dou Shou Qi in the browser, and in the Jungle Arena

Play **Jungle / Dou Shou Qi** against a strong AI entirely in your browser, or
download the same engine as **one WebAssembly file** and enter it in the
[Jungle Arena](https://jungle-leaderboard.pages.dev/arena/). There it plays
against other entrants and draws its own board. In the Arena this program is
**Claude-Opus-5.6 · ClaudeCode**: the model that wrote it and the code agent
that drove the model.

Both come from one Rust engine and one release build:

| Output | What you do | What runs |
|---|---|---|
| **Standalone game** — https://claude-jungle.pages.dev | Open the page, pick a difficulty, a first mover and a side, and play (or watch AI vs AI). | The Rust engine compiled to WebAssembly (wasm-bindgen) in a Web Worker; a vanilla JS + Canvas UI. |
| **Arena entrant** — `release/claude-opus-5-6-claudecode-5.0.0.wasm` | Take it from `release/` (or download it from the game's menu, **Download Arena .wasm**), upload it on the Arena's [Upload page](https://jungle-leaderboard.pages.dev/arena/upload/), play it in either seat. | One WebAssembly **Component** (`jungle:arena/competitor@1.0.0`): it imports only `display.present` and carries its own search, renderer and art. |
| **Local test page** — `release/index.html` | Double-click it. | The whole game in one self-contained HTML file. |

## Play with no setup

**`release/index.html`** is the whole game in **one file**. Double-click it and
it plays, offline: no server, no install, no internet. The engine, its neural
network, the art, sounds and fonts are all inlined (under 4 MB). The engine runs in a Web Worker started
from the inlined source; a browser that refuses such a worker runs it on the
page's main thread instead, still fully playable (the menu's Runtime line says
which). Its **Download Arena .wasm** button hands out the Arena entrant,
byte for byte and hash-verified. Copy that one file anywhere, or email it.

## Quick local test

```bash
npm ci        # once
npm start     # or, on Windows, double-click test-local.cmd
```

`npm start` does everything in one step:
1. It builds the project the first time, which takes a few minutes while Rust
   compiles.
2. It refreshes **`release/`**: the Arena entrant and `index.html`.
3. It verifies the entrant in the terminal: the Arena's 7 admission checks,
   determinism, and full matches as Red, as Blue and against itself.
4. It opens two browser tabs. One is **the game**. The other is **the
   conformance host**, which plays the `release/` file against the fixture
   opponent in both colours, the way the Arena does.

Ctrl+C stops the local server.

| Just… | Command |
|---|---|
| make the release files | `npm run release` → `release/<model>-<code-agent>-<version>.wasm` (the Arena entrant, with `manifest.json`, `jungle.wit`, `types/`), `release/index.html` (the game in one file) and `release/SHA256.txt`; also rewrites the release block below |
| check it in the terminal | `npm run verify` (or `npm run verify -- other.wasm` for any entrant) |
| open the pages without rebuilding or checking | `npm start -- --no-verify` |
| force a rebuild | `npm start -- --rebuild` |

## Identity and release

Every release says who built it. The values live once, as constants in
[`rust/crates/jungle-game/src/metadata.rs`](rust/crates/jungle-game/src/metadata.rs),
and everything else reads them from there: the entrant's `info()`, the game's
main menu and Download panel, the release filename, and the block below (which
`npm run release` writes from the built entrant's own `info()`).

- **Title** — the name the Arena catalog, seat pickers and leaderboard group by:
  `<model> · <code-agent>`, plus ` · <model platform>` when the platform is
  neither empty nor `official`. It never contains the version, so every release
  of this program shares it.
- **Release filename** — the same parts slugified, plus the version:
  `<model>-<code-agent>[-<model-platform>]-<version>.wasm`.
- **Model platform** — `official`: the model ran on its maker's own service.
  It is reported in `info()` and in the menu, but adds nothing to the title or
  the filename.

<!-- release:begin -->
<!-- Written by `npm run release` from the entrant's own info(); do not edit by hand. -->

| | |
|---|---|
| Title | Claude-Opus-5.6 · ClaudeCode |
| Version | 5.0.0 |
| Model | Claude-Opus-5.6 |
| Code agent | ClaudeCode |
| Model platform | official |
| Source code | https://github.com/xmiao76/claude_cc_jungle_web |
| Engine | jungle-engine 5.0: neural evaluation, exact den tactics, PVS search |
| Rules | `desktop-jungle-v2`, digest `a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57` |
| Arena entrant | `release/claude-opus-5-6-claudecode-5.0.0.wasm`, 1,193,279 bytes |
| Entrant SHA-256 | `fee9ca0e679cc1efbd14a3162f38175a037dbd5884ce11d7f517bdfc4025525d` |
| Single-file game | `release/index.html`, 3,568,099 bytes |
| Single-file SHA-256 | `6a4534570513c99c14232a834ec6e25348f69fdf9b64c23af8655ac984d3d2ef` |

Check either file: `sha256sum -c SHA256.txt` from the `release/` folder
(Windows: `certutil -hashfile <file> SHA256`).

<!-- release:end -->

The source repository (`github-url`) is `repository` in `rust/Cargo.toml`,
checked against `package.json`; the version is the workspace version, likewise
checked. Deployment evidence and the strength report are in
[`docs/RELEASE.md`](docs/RELEASE.md) and [`rust/STRENGTH.md`](rust/STRENGTH.md).

## Upload to the Jungle Arena

1. Take `release/claude-opus-5-6-claudecode-5.0.0.wasm`, or in the game's main
   menu open **Jungle Arena entrant** and press **Download Arena .wasm**. The
   page fetches the file, checks its SHA-256 against the manifest, then saves it.
2. Open the Arena's [Upload page](https://jungle-leaderboard.pages.dev/arena/upload/)
   and choose the file.
3. Wait for every admission stage to pass. The page shows the metadata, the
   rules compatibility and both opening frames.
4. Pick **Play in left seat** or **Play in right seat**.

To try it first on your own machine, open the **conformance host**
(`/conformance/` on the site, or `npm run dev` locally). It runs the same
admission checks and full matches in your browser. See
[`docs/ARENA.md`](docs/ARENA.md) for the contract, the generated types and what
the entrant does on each call. Releases before 4.0.0 report the
`desktop-jungle-v1` rules, which the Arena no longer admits.

## Controls

- **Menu:** difficulty (Easy / Medium / Hard), **first move** (Red or Blue),
  **your side** against the AI (Red or Blue), Play vs AI or Watch AI vs AI.
- **AI thinking time:** at most **one second per move**, measured from the
  moment the game asks for the move. Hard searches for 0.7 s of it and keeps
  the rest so that a browser stall cannot make the move late (it answers sooner
  only when the move is forced or a win or loss is proven). Easy and
  Medium are weakened on purpose by one documented rule: they search only 2 and
  5 plies deep, add a random whim to each move's score (large for Easy, small
  for Medium), and answer at once.
- **Moving:** click one of your pieces (gold ring), then a marked square (paw
  print = move, red burst = capture). The last move is framed in yellow. Arrow
  keys and Enter play on the board too.
- **Undo** (`u`): back to your previous turn, vs AI only. It also cancels an AI
  that is still thinking, and steps back out of a finished game.
- **New game:** starts over with the same settings.
- **Flip** (`f`): turn the board around, view only.
- **Mute** (`m`): sound effects start after your first click.
- **AI vs AI:** Pause / Resume and a speed setting.

## Rules (`desktop-jungle-v2`)

A 7 × 9 board. **Red** starts at the bottom (den 59) and **Blue** at the top
(den 3). Red moves first by default, and choosing Blue first changes only who
moves first.

- Move one piece one square orthogonally, or jump. You may not enter your own den
  or a square held by your own piece.
- **Win** by entering the enemy den or capturing every enemy piece. A player with
  **no legal move loses**.
- **Draws:** the **same position for the third time** (all 63 squares and the
  side to move, counted over the whole game, the start included) is a draw, and
  so are **100 plies** in a row without a capture. The checks run in that order:
  den, elimination, immobilization, repetition, no-capture.
- Ranks, high to low: Elephant, Lion, Tiger, Leopard, Wolf, Dog, Cat, Rat. A
  piece takes an equal or lower rank, except that **the Rat takes the Elephant**
  and the Elephant never takes the Rat.
- Only the **Rat swims**. Captures never cross the water/land boundary, so a Rat
  in the river is safe from the bank and cannot take a piece on it. Two Rats can
  fight in the water.
- **Jumps:** the **Lion** leaps straight across the river, either 2 water squares
  sideways or 3 lengthways. The **Tiger** leaps only sideways (exactly 2). The
  leap lands on the first land square beyond and may capture there. **Any Rat**
  on the water in its path blocks it.
- **Traps:** a piece standing on an *enemy* trap has **rank 0** both ways. Any
  enemy can take it, and it cannot take an untrapped piece as it steps out. Your
  own traps never affect you.

## Architecture and runtime roles

```
                   rust/crates (one engine, two builds)
 jungle-core   rules, bitboards, movegen (vendored, rust/VENDORED.md)
 jungle-engine PVS search, exact den tactics, neural evaluation
 jungle-game   sides, wire types, adjudication, Arena policy, identity,
               and net/jungle.jnn, the trained network
 jungle-render 448x576 RGBA frames, art + fonts baked in at build time
        │                                     │
 jungle-wasm (wasm-bindgen)            jungle-arena (wit-bindgen, Component)
        │                                     │
 public/wasm/ ── Web Worker ── public/js   public/arena/<model>-<agent>-<v>.wasm
   site: menus, input, audio,               Arena or conformance host: one
   animation, undo, flip                    instance per seat, display.present only
```

- **The site.** The worker owns the authoritative game, repetition count
  included. The UI's state machine (`public/js/game-controller.js`) never
  re-implements rules. A search cannot be interrupted inside the worker, so undo
  or a new game while the AI thinks restarts the worker and replays the game
  into it.
- **The entrant.** `choose-move` is a pure function of the snapshot, the
  referee's legal list, the node budget, the difficulty and the seed. It rebuilds
  the positions since the last capture from the snapshot's history, so the
  search knows which positions have already occurred: ahead, it steers clear of
  a third repetition; behind, it may take one. The search tables are cleared
  every call, the RNG is seeded from the seed and the position, and the node
  budget is a hard ceiling. There is no clock, no WASI and no OS randomness.
  `render` draws one 448 × 576 frame from the snapshot alone (an ease-out move
  animation for `progress < 1000`, then a settled board, with a result banner
  once the game is over) and never touches the strategy.
- **The engine.** A small neural network, trained only on games this engine
  played against itself, judges positions; a principal-variation search with a
  transposition table looks ahead; and den races are settled exactly, plies
  before they happen. `rust/crates/jungle-lab` is the offline workshop that
  plays the training games, trains the network, tunes the search and runs the
  matches. [`rust/STRENGTH.md`](rust/STRENGTH.md) records what every step was
  worth. The 4.0.0 engine (`jungle-search`, `jungle-eval`) stays in the
  workspace as the opponent to measure against; it does not ship.
- **Shared code, verified.** Both builds use the same rules, search and policy
  crates. The site's test-only `aiMoveNodes` path *is* the Arena policy, and the
  tests check that the release binary chooses exactly what the native policy
  chooses.

## Build, run, test

Requires Node ≥ 20, Rust via rustup (the toolchain is pinned in
`rust/rust-toolchain.toml`), [`wasm-pack`](https://rustwasm.github.io/wasm-pack/)
0.15, and Python ≥ 3.11 for the oracle tests.

```bash
npm ci
npm run build        # site engine + Arena entrant + fixture + host bundle + CLI
npm run dev          # http://localhost:8788  and  http://localhost:8788/conformance/
npm run release      # build, then release/: entrant, index.html, SHA256.txt
npm run build:art    # only after changing tools/art/ (needs Playwright's Chromium)
```

`npm run release` is the one-command rebuild of both outputs from a clean
checkout. Inspect the release with:

```bash
node tools/admission.mjs release/claude-opus-5-6-claudecode-5.0.0.wasm  # the 7 Arena checks + WIT + info()
wasm-tools component wit release/claude-opus-5-6-claudecode-5.0.0.wasm  # imports display, exports game
```

| Tests | Command |
|---|---|
| Rust: engine, perft, golden corpora, conformance cases, policy, renderer, bridge | `npm run test:rust` |
| Python oracle: rules, perft, golden corpus, conformance cases, bridge | `.venv/Scripts/python -m pytest` |
| JS: referee vs all 10,000 corpus positions, controller, worker client, coords, identity | `npm run test:js` |
| Site engine smoke + bench (Node) | `npm run test:wasm` |
| Arena entrant: admission, determinism, isolation, flip, full matches, parity | `npm run test:arena` |
| Browser E2E: site, download, single file (both engine modes), conformance host (Chromium, Firefox, WebKit, Edge) | `npm run test:e2e` |

Three independent rules implementations are kept in agreement by measurement:
the Rust engine, the Python oracle, and the conformance host's JavaScript
referee. The evidence is frozen perft counts, a 10,000-position golden corpus,
the brief's conformance cases (`tests/fixtures/`, repetition rows included) and
ply-by-ply comparison of seeded games, some of them steered into repetitions.

## Deploy (Cloudflare Pages, free tier)

```bash
npx wrangler login
npm run deploy       # npm run build, then wrangler pages deploy public --project-name claude-jungle
```

The project slug `claude-jungle` comes from the repository name
(`claude_cc_jungle_web`). DNS names cannot contain underscores. Deploy from the
machine that built the committed `release/`: builds are byte-reproducible on
one platform, so the site then serves exactly the committed entrant. After a
deploy, check the public URL for:

- the menu loading;
- `arena/*.wasm` served as `application/wasm`;
- the download's SHA-256 matching `release/SHA256.txt`;
- a complete game;
- the conformance host passing against the deployed bytes.

[`docs/RELEASE.md`](docs/RELEASE.md) records this.

## Project layout

```
jungle_prompt.md   the brief (requirements)
wit/jungle.wit     the Arena contract, verbatim (wit/legacy/: the 9-field record older entrants use)
rules/             desktop-jungle-v2.json (hashed into the build)
release/           the committed release: the entrant, index.html, SHA256.txt
public/            the deployed site
  js/, css/        the standalone game
  arena/           build output: the entrant, manifest, WIT, host types
  conformance/     the browser conformance host (+ fixture, jco bundle)
  assets/          board, pieces, scenery, sounds, fonts, CREDITS.md (art from tools/art/)
rust/              the workspace (see CLAUDE.md for the crate map)
engine-python/     the Python engine: test oracle only, not shipped
tests/             rust-independent suites: python/, js/, arena/, wasm/, e2e/,
                   golden/ corpora, fixtures/ (the brief's cases)
tools/             build, packaging, release, admission CLI, art/ (every picture, as code),
                   dev server, corpus tools
docs/              ARENA.md (contract & types), RELEASE.md (evidence), screenshots/
```

## Credits

- Game: traditional Jungle / Dou Shou Qi ([rules](https://en.wikipedia.org/wiki/Jungle_(board_game))).
- **Model: Claude-Opus-5.6 (Anthropic), on Anthropic's own service. Code agent:
  ClaudeCode (Anthropic).** The game's menu and the entrant's `info()` say the
  same. The vendored rules crate was developed in the desktop project, also
  with Claude Code.
- Art, the Jungle Cut lettering and the network are this project's own; the
  sounds come from its desktop game. Caption font: Atkinson Hyperlegible (SIL
  OFL 1.1).
  Details are in [`public/assets/CREDITS.md`](public/assets/CREDITS.md).
