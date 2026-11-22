# Claude Jungle 3.1.0 — release

| File | What it is |
|---|---|
| **`claude-jungle-3.1.0.html`** | The whole game in one self-contained page (868,638 bytes). **Double-click it to play** — no server, no internet, nothing else needed. Its "Download Arena .wasm" button hands out the entrant below. |
| **`jungle-claude-3.1.0.wasm`** | The Jungle Arena entrant: one WebAssembly Component implementing `jungle:arena/competitor@1.0.0` (`jungle.wit`). The only file to upload to the Arena. |

## The Arena entrant

| | |
|---|---|
| Size | 385,760 bytes |
| SHA-256 | `df630c97c698bd369ae919246972bd8704efcdfe7cee7957f3d4a9e861e3be2b` |
| Title / version | Claude Jungle 3.1.0 |
| Model / code agent | Claude Opus 5.5 / Claude Code |
| Source code | https://github.com/xmiao76/claude_cc_jungle_web |
| Engine | jungle-search 3.0: alpha-beta PVS with quiescence |
| Runtime | Rust 1.94.1, wasm32-unknown-unknown, WebAssembly Component Model |
| Rules | desktop-jungle-v1 (`a0936f1eee833dd11107ed581dc7c5c2f72f0612d9fc7055c93a1d2fbb0c3d63`) |

Check the file is intact: `certutil -hashfile jungle-claude-3.1.0.wasm SHA256` (Windows) or
`sha256sum jungle-claude-3.1.0.wasm` (macOS/Linux) must print the SHA-256 above.

## Test it locally

From the repository root:

| | |
|---|---|
| **Just play** | Double-click `claude-jungle-3.1.0.html`. |
| **Everything, one step** | `npm start` — or double-click `test-local.cmd` on Windows. Builds if needed, refreshes this folder, verifies the entrant in the terminal, then opens the game and the conformance host (which plays this exact `.wasm` against the fixture in both colours) in your browser. |
| Terminal only | `npm run verify` — the Arena's 7 admission checks, determinism, and three full matches (as Red, as Blue, against itself) on the `.wasm`. |
| Any other entrant | `npm run verify -- path/to/other.wasm`, or pick it in the conformance host. |

## Upload it to the Arena

1. Open https://jungle-leaderboard.pages.dev/arena/upload/ and choose `jungle-claude-3.1.0.wasm`.
2. Wait for every admission stage to pass (it shows the metadata, the rules
   compatibility and both opening frames).
3. Pick **Play in left seat** or **Play in right seat**.

`manifest.json` records the admission results this build passed; `jungle.wit`
is the contract it implements.
