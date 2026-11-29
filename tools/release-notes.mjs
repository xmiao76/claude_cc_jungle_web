#!/usr/bin/env node
// Print the release facts docs/RELEASE.md records, straight from the build
// outputs, so the document never drifts from the files it describes.
//
//   node tools/release-notes.mjs

import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const tryRun = (cmd, args) => {
  try { return execFileSync(cmd, args, { encoding: 'utf8' }).trim(); } catch { return 'unavailable'; }
};

const manifest = JSON.parse(readFileSync(join(ROOT, 'public/arena/manifest.json'), 'utf8'));
const fixture = join(ROOT, 'public/conformance/fixture/jungle-fixture-1.0.0.wasm');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const rules = `rules/${manifest.metadata.rulesId}.json`;
const single = join(ROOT, 'release', 'index.html');

console.log('## Artifacts\n');
console.log('| File | Bytes | SHA-256 |\n|---|---|---|');
console.log(`| \`arena/${manifest.file}\` | ${manifest.size} | \`${manifest.sha256}\` |`);
if (existsSync(fixture)) console.log(`| \`conformance/fixture/jungle-fixture-1.0.0.wasm\` | ${readFileSync(fixture).length} | \`${sha(fixture)}\` |`);
if (existsSync(single)) console.log(`| \`release/index.html\` (single-file game) | ${readFileSync(single).length} | \`${sha(single)}\` |`);
console.log(`| \`${rules}\` (= rules-digest) | ${readFileSync(join(ROOT, rules)).length} | \`${sha(join(ROOT, rules))}\` |`);
console.log(`| \`wasm/jungle_wasm_bg.wasm\` (site engine) | ${readFileSync(join(ROOT, 'public/wasm/jungle_wasm_bg.wasm')).length} | \`${sha(join(ROOT, 'public/wasm/jungle_wasm_bg.wasm'))}\` |`);

console.log('\n## info()\n');
for (const [k, v] of Object.entries(manifest.metadata)) console.log(`- ${k}: ${v}`);

console.log('\n## Toolchain\n');
console.log(`- ${tryRun('rustc', ['--version'])}`);
console.log(`- ${tryRun('wasm-pack', ['--version'])}`);
console.log(`- node ${process.version}`);
for (const dep of ['@bytecodealliance/jco-transpile', 'esbuild', '@playwright/test', 'pngjs']) {
  console.log(`- ${dep} ${pkg.devDependencies[dep]}`);
}
const lock = readFileSync(join(ROOT, 'rust/Cargo.lock'), 'utf8');
const witBindgen = lock.match(/name = "wit-bindgen"\nversion = "([^"]+)"/)?.[1];
console.log(`- wit-bindgen ${witBindgen}`);

const reports = join(ROOT, 'reports');
if (existsSync(reports)) {
  console.log('\n## Timings (Playwright, local)\n');
  console.log('| Browser | Cold load | Engine boot | Easy | Medium | Hard |\n|---|---|---|---|---|---|');
  for (const f of readdirSync(reports).filter((x) => x.startsWith('timings-'))) {
    const d = JSON.parse(readFileSync(join(reports, f), 'utf8'));
    const ai = (x) => `${x.ms} ms, depth ${x.depth}`;
    console.log(`| ${d.browser} | ${d.coldLoadMs} ms | ${d.bootMs} ms | ${ai(d.ai.easy)} | ${ai(d.ai.medium)} | ${ai(d.ai.hard)} (${(d.ai.hard.nodes / 1e6).toFixed(1)}M nodes) |`);
  }
  const games = readdirSync(reports).filter((x) => x.startsWith('hard-game-'));
  if (games.length) {
    console.log('\n## A full Hard AI-vs-AI game on the clock (Playwright, local)\n');
    console.log('| Browser | Plies | Result | Median move | Slowest move | Moves over 1 s |\n|---|---|---|---|---|---|');
    for (const f of games) {
      const d = JSON.parse(readFileSync(join(reports, f), 'utf8'));
      const result = d.result?.side ? `${d.result.side} by ${d.result.reason}` : `draw, ${d.result?.reason}`;
      console.log(`| ${d.browser} | ${d.plies} | ${result} | ${d.medianMs} ms | ${d.maxMs} ms | ${d.overOneSecond} |`);
    }
  }
}
