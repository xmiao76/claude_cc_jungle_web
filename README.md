# Claude Jungle — Dou Shou Qi in the browser, and in the Jungle Arena

Play **Jungle / Dou Shou Qi** against a strong AI entirely in your browser, or
download the same engine as **one WebAssembly file** and enter it in the
[Jungle Arena](https://jungle-leaderboard.pages.dev/arena/). There it plays
against other entrants and draws its own board.

Both come from one Rust engine and one release build:

| Output | What you do | What runs |
|---|---|---|
| **Standalone game** — https://claude-jungle.pages.dev | Open the page, pick a difficulty, a first mover and a side, and play (or watch AI vs AI). | The Rust engine compiled to WebAssembly (wasm-bindgen) in a Web Worker; a vanilla JS + Canvas UI. |
| **Arena entrant** — `release/jungle-claude-3.1.0.wasm` | Take it from `release/` (or download it from the game's menu, **Download Arena .wasm**), upload it on the Arena's [Upload page](https://jungle-leaderboard.pages.dev/arena/upload/), play it in either seat. | One WebAssembly **Component** (`jungle:arena/competitor@1.0.0`): it imports only `display.present` and carries its own search, renderer and art. |

## Play with no setup

**`release/claude-jungle-3.1.0.html`** is the whole game in **one file**. Double-click it
and it plays, offline: no server, no install, no internet. The engine, art,
sounds and font are all inlined (about 0.85 MB). Its **Download Arena .wasm**
button hands out the Arena entrant, hash-verified. Copy that one file anywhere,
or email it.

## Quick local test

```bash
npm ci        # once
npm start     # or, on Windows, double-click test-local.cmd
```

`npm start` does everything in one step:
1. It builds the project the first time, which takes a few minutes while Rust
   compiles.
2. It refreshes **`release/`**, the folder that holds the final single file,
   `jungle-claude-3.1.0.wasm`.
3. It verifies that exact file in the terminal: the Arena's 7 admission
   checks, determinism, and full matches as Red, as Blue and against itself.
4. It opens two browser tabs. One is **the game**. The other is **the
   conformance host**, which plays the `release/` file against the fixture
   opponent in both colours, the way the Arena does.

Ctrl+C stops the local server.

| Just… | Command |
|---|---|
| make the release files | `npm run release` → `release/jungle-claude-3.1.0.wasm` (the Arena entrant, + `.sha256`, `manifest.json`) and `release/claude-jungle-3.1.0.html` (the game in one file) |
| check it in the terminal | `npm run verify` (or `npm run verify -- other.wasm` for any entrant) |
| open the pages without rebuilding or checking | `npm start -- --no-verify` |
| force a rebuild | `npm start -- --rebuild` |

## Identity

| | |
|---|---|
| Title | **Claude Jungle** (the Arena groups releases by title, so this never changes) |
| Version | 3.1.0 (`rust/Cargo.toml` and `package.json`, checked to agree) |
| Model | **Claude Opus 5.5** (Anthropic) |
| Code agent | **Claude Code** (Anthropic) |
| Source code | https://github.com/xmiao76/claude_cc_jungle_web — the entrant's required `github-url`, linked from the game's menu (`repository` in `rust/Cargo.toml`, checked against `package.json`) |
| Engine | jungle-search 3.0: alpha-beta PVS with quiescence |
| Rules | `desktop-jungle-v1`, digest `a0936f1eee833dd11107ed581dc7c5c2f72f0612d9fc7055c93a1d2fbb0c3d63` |
| Entrant SHA-256 | Shown in the game's menu and in `arena/manifest.json` / `arena/<file>.sha256` beside the file. The deployed release is recorded in [`docs/RELEASE.md`](docs/RELEASE.md). |

## Upload to the Jungle Arena

1. In the game's main menu open **Jungle Arena entrant** and press
   **Download Arena .wasm**. The page fetches the file, checks its SHA-256
   against the manifest, then saves it.
2. Open the Arena's [Upload page](https://jungle-leaderboard.pages.dev/arena/upload/)
   and choose the file.
3. Wait for every admission stage to pass. The page shows the metadata, the
   rules compatibility and both opening frames.
4. Pick **Play in left seat** or **Play in right seat**.

To try it first on your own machine, open the **conformance host**
(`/conformance/` on the site, or `npm run dev` locally). It runs the same
admission checks and full matches in your browser. See
[`docs/ARENA.md`](docs/ARENA.md) for the contract, the generated types and what
the entrant does on each call.

## Controls

- **Menu:** difficulty (Easy / Medium / Hard), **first move** (Red or Blue),
  **your side** against the AI (Red or Blue), Play vs AI or Watch AI vs AI.
- **AI thinking time:** at most **one second per move**, measured from the
  moment the game asks for the move. Hard uses the whole second (it answers
  sooner only when the move is forced or a win or loss is proven); Easy and
  Medium search 3 and 5 plies deep and answer at once.
- **Moving:** click one of your pieces (gold frame), then a highlighted square
  (green dot = move, red ring = capture). The last move is tinted yellow.
- **Undo** (`u`): back to your previous turn, vs AI only. It also cancels an AI
  that is still thinking.
- **Flip** (`f`): turn the board around, view only.
- **Mute** (`m`): sound effects start after your first click.
- **AI vs AI:** Pause / Resume and a speed setting.

## Rules (`desktop-jungle-v1`)

A 7 × 9 board. **Red** starts at the bottom (den 59) and **Blue** at the top
(den 3). Red moves first by default, and choosing Blue first changes only who
moves first.

- Move one piece one square orthogonally, or jump. You may not enter your own den
  or a square held by your own piece.
- **Win** by entering the enemy den or capturing every enemy piece. A player with
  **no legal move loses**. **100 plies** in a row without a capture is a draw.
  The checks run in that order: den, elimination, immobilization, no-capture.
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
 jungle-core   rules, bitboards, movegen   ┐
 jungle-eval   static evaluation           ├─ vendored engine (rust/VENDORED.md)
 jungle-search PVS, TT, SEE, quiescence    ┘
 jungle-game   sides, wire types, adjudication, Arena policy, identity
 jungle-render 448x576 RGBA frames, art + font baked in at build time
        │                                     │
 jungle-wasm (wasm-bindgen)            jungle-arena (wit-bindgen, Component)
        │                                     │
 public/wasm/ ── Web Worker ── public/js   public/arena/jungle-claude-3.1.0.wasm
   site: menus, input, audio,               Arena or conformance host: one
   animation, undo, flip                    instance per seat, display.present only
```

- **The site.** The worker owns the authoritative game. The UI's state machine
  (`public/js/game-controller.js`) never re-implements rules. A search cannot be
  interrupted inside the worker, so undo or a new game while the AI thinks
  restarts the worker and replays the game into it.
- **The entrant.** `choose-move` is a pure function of the snapshot, the
  referee's legal list, the node budget, the difficulty and the seed. The search
  tables are cleared every call, the RNG is seeded from the seed and the
  position, and the node budget is a hard ceiling. There is no clock, no WASI and
  no OS randomness. `render` draws one 448 × 576 frame from the snapshot alone
  (an ease-out move animation for `progress < 1000`, then a settled board, with a
  result banner once the game is over) and never touches the strategy.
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
```

`npm run build` is the one-command rebuild of both outputs from a clean
checkout. Inspect the release with:

```bash
node tools/admission.mjs public/arena/jungle-claude-3.1.0.wasm   # the 7 Arena checks + WIT + info()
```

| Tests | Command |
|---|---|
| Rust: engine, perft, golden corpora, conformance cases, policy, renderer, bridge | `npm run test:rust` |
| Python oracle: rules, perft, golden corpus, conformance cases, bridge | `.venv/Scripts/python -m pytest` |
| JS: referee vs all 10,000 corpus positions, controller, worker client, coords | `npm run test:js` |
| Site engine smoke + bench (Node) | `npm run test:wasm` |
| Arena entrant: admission, determinism, isolation, flip, full matches, parity | `npm run test:arena` |
| Browser E2E: site, download, conformance host (Chromium, Firefox, WebKit, Edge) | `npm run test:e2e` |

Three independent rules implementations are kept in agreement by measurement:
the Rust engine, the Python oracle, and the conformance host's JavaScript
referee. The evidence is frozen perft counts, a 10,000-position golden corpus,
the brief's conformance cases (`tests/fixtures/`) and ply-by-ply comparison of
seeded games.

## Deploy (Cloudflare Pages, free tier)

```bash
npx wrangler login
npm run deploy       # npm run build, then wrangler pages deploy public --project-name claude-jungle
```

The project slug `claude-jungle` comes from the repository name
(`claude_cc_jungle_web`). DNS names cannot contain underscores. After a deploy,
check the public URL for:

- the menu loading;
- `arena/*.wasm` served as `application/wasm`;
- the download's SHA-256 matching the manifest;
- a complete game;
- the conformance host passing against the deployed bytes.

[`docs/RELEASE.md`](docs/RELEASE.md) records this.

## Project layout

```
jungle_prompt.md   the brief (requirements)
wit/jungle.wit     the Arena contract, verbatim
rules/             desktop-jungle-v1.json (hashed into the build)
public/            the deployed site
  js/, css/        the standalone game
  arena/           build output: the entrant, manifest, WIT, host types
  conformance/     the browser conformance host (+ fixture, jco bundle)
  assets/          tiles, pieces (red derived from blue), sounds, font, CREDITS.md
rust/              the workspace (see CLAUDE.md for the crate map)
engine-python/     the Python engine: test oracle only, not shipped
tests/             rust-independent suites: python/, js/, arena/, wasm/, e2e/,
                   golden/ corpora, fixtures/ (the brief's cases)
tools/             build, packaging, admission CLI, recolor, dev server, corpus tools
docs/              ARENA.md (contract & types), RELEASE.md (evidence)
```

## Credits

- Game: traditional Jungle / Dou Shou Qi ([rules](https://en.wikipedia.org/wiki/Jungle_(board_game))).
- **Model: Claude Opus 5.5 (Anthropic). Code agent: Claude Code (Anthropic).**
  The game's menu and the entrant's `info()` say the same. The vendored Rust
  engine was developed in the desktop project, also with Claude Code.
- Art and sounds are the project's own, from the desktop game. The red pieces
  are derived from the blue ones. Font: Atkinson Hyperlegible (SIL OFL 1.1).
  Details are in [`public/assets/CREDITS.md`](public/assets/CREDITS.md).
