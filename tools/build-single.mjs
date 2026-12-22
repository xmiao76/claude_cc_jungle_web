#!/usr/bin/env node
// Build the whole game as ONE self-contained HTML file.
//
//   node tools/build-single.mjs            -> release/index.html
//
// Double-click the file and the game runs: no server, no network, no other
// files. Browsers refuse to fetch neighbouring files or start workers from disk
// for a page opened from file://, so everything is inlined:
//
//   * the page's JavaScript, bundled by esbuild, with public/js/resources.js
//     swapped for tools/single/resources-embedded.js;
//   * the stylesheets, with the fonts and the backdrop as data URIs;
//   * the engine worker as text -- wasm-bindgen glue, engine-worker.js and the
//     engine's .wasm (base64) -- started from a blob URL where the browser
//     allows one, and otherwise run from the same text on the page's main
//     thread (tools/single/resources-embedded.js);
//   * the board, tokens, portraits and sounds, and the Arena entrant with its manifest, so
//     "Download Arena .wasm" still works offline and still verifies the hash.
//
// Requires a build (`npm run build`). `npm run release` runs this too.

import { build } from 'esbuild';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isMain } from './lib/is-main.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'public');
/** The single-file game's name in release/: the brief's `release/index.html`. */
export const SINGLE_FILE = 'index.html';

const MIME = { '.png': 'image/png', '.webp': 'image/webp', '.wav': 'audio/wav', '.ttf': 'font/ttf', '.json': 'application/json', '.wasm': 'application/wasm' };
const b64 = (p) => readFileSync(p).toString('base64');
const typeOf = (p) => MIME[p.slice(p.lastIndexOf('.'))] ?? 'application/octet-stream';

/**
 * Text that will sit inside a <script> element must not close it early, nor
 * open the HTML parser's "<!-- ... <script" escape state, which would swallow
 * the rest of the page.
 */
function scriptSafe(text, what) {
  if (/<\/script/i.test(text)) throw new Error(`${what} contains "</script" and cannot be inlined`);
  if (text.includes('<!--')) throw new Error(`${what} contains "<!--" and cannot be inlined`);
  return text;
}

/** A stylesheet with every picture and font it names turned into a data URI. */
function embeddedCss(name) {
  const css = readFileSync(join(PUBLIC, 'css', name), 'utf8')
    .replace(/url\("\.\.\/(assets\/[^"]+)"\)/g, (_, rel) => `url("data:${typeOf(rel)};base64,${b64(join(PUBLIC, rel))}")`);
  if (css.includes('../assets/')) throw new Error(`${name} references an asset that was not inlined`);
  return css;
}

/**
 * One line ending, LF, whatever the checkout: a Windows checkout
 * (core.autocrlf) has CRLF sources, and the committed release/index.html must
 * rebuild to the same bytes from either.
 */
const lf = (text) => text.replace(/\r\n/g, '\n');

export async function buildSingle({ outDir = join(ROOT, 'release') } = {}) {
  const manifest = JSON.parse(readFileSync(join(PUBLIC, 'arena', 'manifest.json'), 'utf8'));
  const { title, gameVersion: version } = manifest.metadata;

  // 1. The page script, with the embedded resources module swapped in.
  const embeddedResources = join(ROOT, 'tools', 'single', 'resources-embedded.js');
  const bundle = await build({
    entryPoints: [join(PUBLIC, 'js', 'main.js')],
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    write: false,
    logLevel: 'warning',
    plugins: [{
      name: 'embedded-resources',
      setup(b) {
        b.onResolve({ filter: /\/resources\.js$/ }, () => ({ path: embeddedResources }));
      },
    }],
  });
  const pageScript = scriptSafe(bundle.outputFiles[0].text, 'the page bundle');

  // 2. The engine worker: wasm bytes, then the no-modules glue, then the worker.
  const workerSource = scriptSafe([
    `self.JUNGLE_WASM_BASE64 = "${b64(join(PUBLIC, 'wasm', 'jungle_wasm_bg.wasm'))}";`,
    readFileSync(join(PUBLIC, 'wasm', 'jungle_wasm.js'), 'utf8'),
    readFileSync(join(PUBLIC, 'js', 'engine-worker.js'), 'utf8'),
  ].join('\n'), 'the engine worker');

  // 3. Every file the page asks resources.js for, by its path under public/.
  const files = {};
  const add = (rel) => { files[rel] = { type: typeOf(rel), b64: b64(join(PUBLIC, rel)) }; };
  for (const dir of ['board', 'pieces', 'heads', 'sounds']) {
    for (const f of readdirSync(join(PUBLIC, 'assets', dir)).sort()) add(`assets/${dir}/${f}`);
  }
  add('assets/fonts/OFL.txt'); // the caption font's licence goes where the font goes
  add('arena/manifest.json');
  add(`arena/${manifest.file}`);
  const embedJson = scriptSafe(JSON.stringify(files), 'the embedded files');

  // 4. The page, with its icon and stylesheets inlined where they stand.
  let html = readFileSync(join(PUBLIC, 'index.html'), 'utf8');
  const replace = (from, to) => {
    if (!html.includes(from)) throw new Error(`index.html no longer contains ${JSON.stringify(from)}`);
    html = html.replace(from, () => to);
  };
  replace('<html lang="en">', '<html lang="en" data-embedded>');
  replace('<link rel="icon" href="assets/icon.png">',
    `<link rel="icon" href="data:image/png;base64,${b64(join(PUBLIC, 'assets', 'icon.png'))}">`);
  for (const name of readdirSync(join(PUBLIC, 'css'))) {
    replace(`<link rel="stylesheet" href="css/${name}">`, `<style>\n${embeddedCss(name)}\n</style>`);
  }
  if (/<link[^>]+href="(?!data:)/.test(html)) throw new Error('index.html links a file that was not inlined');
  replace('<script type="module" src="js/main.js"></script>', [
    `<!-- ${`${title} ${version}`.replace(/--/g, '- -')}, single-file build: everything below is inlined. -->`,
    `<script type="application/json" id="jungle-embed">${embedJson}</script>`,
    `<script type="text/plain" id="jungle-worker-src">${workerSource}</script>`,
    `<script>${pageScript}</script>`,
  ].join('\n  '));

  mkdirSync(outDir, { recursive: true });
  const out = join(outDir, SINGLE_FILE);
  for (const f of readdirSync(outDir)) {
    // The pre-4.0 versioned name: never leave one beside the current file.
    if (/^claude-jungle-.*\.html$/.test(f)) rmSync(join(outDir, f));
  }
  html = lf(html);
  writeFileSync(out, html);
  return { path: out, bytes: Buffer.byteLength(html), version };
}

if (isMain(import.meta.url)) {
  buildSingle().then(({ path, bytes }) => {
    console.log(`${path}\n  ${bytes.toLocaleString('en-US')} bytes — double-click to play, no server needed`);
  }).catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
