# Credits and licences for bundled assets

Everything below is served by the site and, where marked, compiled into the
Arena entrant (`arena/<model>-<code-agent>[-<platform>]-<version>.wasm`).

| Asset | Origin | Licence | In the entrant |
|---|---|---|---|
| `tiles/*.png` (land, river, trap, den, icon) | This project's own art, from the companion desktop game (`claude_cc_jungle`, `gui/assets/`) | Same as this repository | yes (land, river, trap, den) |
| `pieces/*_blue.png` | This project's own art, from the desktop game | Same as this repository | yes |
| `pieces/*_red.png` | Derived from the blue set by `tools/recolor-pieces.mjs` (only the blue hue band is rotated to red) | Same as this repository | yes |
| `sounds/*.wav` | This project's own sounds, from the desktop game | Same as this repository | no (the Arena has no audio) |
| `fonts/AtkinsonHyperlegible-Bold.ttf` | Atkinson Hyperlegible, © 2020 Braille Institute of America, Inc. | SIL Open Font License 1.1 — see `fonts/OFL.txt` | yes (rasterized glyph atlas) |

The conformance host (`conformance/`) also serves a browser build of
`@bytecodealliance/jco-transpile` 0.24.0 under `conformance/vendor/jco/`
(Apache-2.0 WITH LLVM-exception; licence text alongside it).

Model and code agent: **Claude Opus 5.5** (Anthropic), working in **Claude Code**.
