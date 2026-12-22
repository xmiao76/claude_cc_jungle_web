# Credits and licences for bundled assets

Everything below is served by the site, inlined into the one-file game and,
where marked, compiled into the Arena entrant
(`arena/<model>-<code-agent>[-<platform>]-<version>.wasm`).

| Asset | Origin | Licence | In the entrant |
|---|---|---|---|
| `pieces/`, `heads/`, `board/`, the page's scenery and `icon.png` | This project's own art. Drawn as vector paper cut-outs by the scripts in `tools/art/` and rasterised by `npm run build:art` | Same as this repository | yes, the same drawings at the frame's own size (`rust/crates/jungle-render/art/`) |
| `fonts/JungleCut.ttf` (titles, buttons) | This project's own typeface, cut by `tools/art/lettering.mjs` | Same as this repository | yes (rasterised glyphs) |
| `fonts/AtkinsonHyperlegible-Bold.ttf` (labels) | Atkinson Hyperlegible, © 2020 Braille Institute of America, Inc. | SIL Open Font License 1.1, see `fonts/OFL.txt` | yes (rasterised glyphs) |
| `sounds/*.wav` | This project's own sounds, from the desktop game | Same as this repository | no (the Arena has no audio) |

The evaluation network (`rust/crates/jungle-game/net/jungle.jnn`) was trained by
`rust/crates/jungle-lab` on games this engine played against itself. It contains
no data from any other program.

The conformance host (`conformance/`) also serves a browser build of
`@bytecodealliance/jco-transpile` 0.24.0 under `conformance/vendor/jco/`
(Apache-2.0 WITH LLVM-exception; licence text alongside it).

Model and code agent: **Claude Opus 5.5** (Anthropic), working in **Claude Code**.
