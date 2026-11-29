# Claude-Opus-5.5 · ClaudeCode 4.0.0 — release

| File | What it is |
|---|---|
| **`index.html`** | The whole game in one self-contained page. **Double-click it to play** — no server, no internet, nothing else needed. Its "Download Arena .wasm" button hands out the entrant below, byte for byte. |
| **`claude-opus-5-5-claudecode-4.0.0.wasm`** | The Jungle Arena entrant: one WebAssembly Component implementing `jungle:arena/competitor@1.0.0` (`jungle.wit`). The only file to upload to the Arena. |
| `SHA256.txt` | Both files' SHA-256, for `sha256sum -c SHA256.txt`. |
| `manifest.json` | The entrant's `info()`, size, hash and the admission results this build passed. |
| `jungle.wit`, `types/` | The contract it implements, and the TypeScript declarations jco generates for a host. |

## Identity and hashes

| | |
|---|---|
| Title | Claude-Opus-5.5 · ClaudeCode |
| Version | 4.0.0 |
| Model | Claude-Opus-5.5 |
| Code agent | ClaudeCode |
| Model platform | official |
| Source code | https://github.com/xmiao76/claude_cc_jungle_web |
| Engine | jungle-search 4.0: alpha-beta PVS with quiescence, threefold-aware |
| Rules | `desktop-jungle-v2`, digest `a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57` |
| Arena entrant | `claude-opus-5-5-claudecode-4.0.0.wasm`, 393,096 bytes |
| Entrant SHA-256 | `4e41fead7914d473eebe6c8864713d488425667c17c7d2f896ad21935f326630` |
| Single-file game | `index.html`, 887,560 bytes |
| Single-file SHA-256 | `e1591690dd8c8b8bd0ad3ed9ed4dc9f302bb746db44f96b0d8fd3353cb597c03` |
| Runtime | Rust 1.94.1, wasm32-unknown-unknown, WebAssembly Component Model |

Check the files are intact: `sha256sum -c SHA256.txt` (macOS/Linux), or
`certutil -hashfile claude-opus-5-5-claudecode-4.0.0.wasm SHA256` (Windows) must print the SHA-256 above.

## Test it locally

From the repository root:

| | |
|---|---|
| **Just play** | Double-click `index.html`. |
| **Everything, one step** | `npm start` — or double-click `test-local.cmd` on Windows. Builds if needed, refreshes this folder, verifies the entrant in the terminal, then opens the game and the conformance host (which plays this exact `.wasm` against the fixture in both colours) in your browser. |
| Terminal only | `npm run verify` — the Arena's 7 admission checks, determinism, and three full matches (as Red, as Blue, against itself) on the `.wasm`. |
| Any other entrant | `npm run verify -- path/to/other.wasm`, or pick it in the conformance host. |

## Upload it to the Arena

1. Open https://jungle-leaderboard.pages.dev/arena/upload/ and choose `claude-opus-5-5-claudecode-4.0.0.wasm`.
2. Wait for every admission stage to pass (it shows the metadata, the rules
   compatibility and both opening frames).
3. Pick **Play in left seat** or **Play in right seat**.

Strength and release evidence: `docs/RELEASE.md` and `rust/STRENGTH.md`.
