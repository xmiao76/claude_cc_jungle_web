#!/usr/bin/env node
// Put the final release files in ./release, and record them in README.md.
//
//   npm run release                 build everything, then assemble release/
//   npm run release -- --no-build   assemble from what the last build produced
//
// release/ then holds the two final files, both committed so a fresh clone can
// play and upload without building:
//   * <model>-<code-agent>[-<platform>]-<version>.wasm -- the Arena entrant,
//     the one file to upload, named from its own info() (tools/lib/identity.mjs);
//   * index.html -- the whole game in one self-contained page: double-click it
//     to play, no server (tools/build-single.mjs);
// beside SHA256.txt (both hashes, `sha256sum -c` format), the entrant's
// manifest (info() and admission results), the WIT, the generated host types,
// and a README. Older entrants are removed, so there is never a doubt which
// files are the release. The top-level README.md's release block -- identity,
// filenames, both SHA-256 values -- is rewritten from the same info().

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSingle } from './build-single.mjs';
import { isMain } from './lib/is-main.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARENA = join(ROOT, 'public', 'arena');
const RELEASE = join(ROOT, 'release');
const README = join(ROOT, 'README.md');
export const BLOCK_BEGIN = '<!-- release:begin -->';
export const BLOCK_END = '<!-- release:end -->';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const n = (x) => x.toLocaleString('en-US');

export function releaseFile() {
  const manifestPath = join(ARENA, 'manifest.json');
  if (!existsSync(manifestPath)) return null;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return { manifest, path: join(RELEASE, manifest.file) };
}

export async function makeRelease({ build = true } = {}) {
  if (build) {
    const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'build.mjs')], { cwd: ROOT, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('the build failed');
  }
  const found = releaseFile();
  if (!found) throw new Error('no build output in public/arena/ — run `npm run release` (it builds first)');
  const { manifest } = found;
  const source = join(ARENA, manifest.file);
  const bytes = readFileSync(source);
  const sha = sha256(bytes);
  if (sha !== manifest.sha256) throw new Error(`${manifest.file} hashes to ${sha}, manifest says ${manifest.sha256}`);

  mkdirSync(RELEASE, { recursive: true });
  for (const f of readdirSync(RELEASE)) {
    // Earlier entrants (any name), their sidecar hashes, and the single file
    // under its pre-4.0 name.
    const stale = (/\.wasm(\.sha256)?$/.test(f) && f !== manifest.file) || /^claude-jungle-.*\.html$/.test(f);
    if (stale) rmSync(join(RELEASE, f));
  }
  copyFileSync(source, join(RELEASE, manifest.file));
  copyFileSync(join(ARENA, 'manifest.json'), join(RELEASE, 'manifest.json'));
  copyFileSync(join(ROOT, 'wit', 'jungle.wit'), join(RELEASE, 'jungle.wit'));
  rmSync(join(RELEASE, 'types'), { recursive: true, force: true });
  cpSync(join(ARENA, 'types'), join(RELEASE, 'types'), { recursive: true });

  const single = await buildSingle({ outDir: RELEASE });
  const html = { file: basename(single.path), bytes: single.bytes, sha: sha256(readFileSync(single.path)) };
  const wasm = { file: manifest.file, bytes: bytes.length, sha };
  writeFileSync(join(RELEASE, 'SHA256.txt'), `${wasm.sha}  ${wasm.file}\n${html.sha}  ${html.file}\n`);
  writeFileSync(join(RELEASE, 'README.md'), releaseReadme(manifest, wasm, html));
  updateRootReadme(manifest.metadata, wasm, html);
  return { file: join(RELEASE, manifest.file), manifest, sha, size: bytes.length, single, html };
}

/** The identity and file table, shared by both READMEs. */
function identityRows(i, wasm, html, prefix = '') {
  return [
    '| | |',
    '|---|---|',
    `| Title | ${cell(i.title)} |`,
    `| Version | ${cell(i.gameVersion)} |`,
    `| Model | ${cell(i.model)} |`,
    `| Code agent | ${cell(i.codeAgent)} |`,
    ...(i.modelPlatform ? [`| Model platform | ${cell(i.modelPlatform)} |`] : []),
    `| Source code | ${cell(i.githubUrl)} |`,
    `| Engine | ${cell(i.engineVersion)} |`,
    `| Rules | \`${i.rulesId}\`, digest \`${i.rulesDigest}\` |`,
    `| Arena entrant | \`${prefix}${wasm.file}\`, ${n(wasm.bytes)} bytes |`,
    `| Entrant SHA-256 | \`${wasm.sha}\` |`,
    `| Single-file game | \`${prefix}${html.file}\`, ${n(html.bytes)} bytes |`,
    `| Single-file SHA-256 | \`${html.sha}\` |`,
  ];
}

/**
 * Replace what lies between the one BLOCK_BEGIN and the one BLOCK_END in
 * `text` with `lines`, in the text's own line endings. Throws unless each
 * marker appears exactly once, in that order.
 */
export function replaceBlock(text, lines) {
  const count = (marker) => text.split(marker).length - 1;
  if (count(BLOCK_BEGIN) !== 1 || count(BLOCK_END) !== 1) {
    throw new Error(`README.md must hold exactly one ${BLOCK_BEGIN} ... ${BLOCK_END} block`);
  }
  const start = text.indexOf(BLOCK_BEGIN);
  const end = text.indexOf(BLOCK_END, start);
  if (end < 0) throw new Error(`${BLOCK_END} comes before ${BLOCK_BEGIN} in README.md`);
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return text.slice(0, start) + lines.join(eol) + eol + text.slice(end);
}

/** A value inside a Markdown table cell. */
const cell = (v) => String(v).replace(/\|/g, '\\|');

/** Rewrite README.md's release block; the markers must be there. */
function updateRootReadme(i, wasm, html) {
  const block = [
    BLOCK_BEGIN,
    '<!-- Written by `npm run release` from the entrant\'s own info(); do not edit by hand. -->',
    '',
    ...identityRows(i, wasm, html, 'release/'),
    '',
    'Check either file: `sha256sum -c SHA256.txt` from the `release/` folder',
    '(Windows: `certutil -hashfile <file> SHA256`).',
    '',
  ];
  writeFileSync(README, replaceBlock(readFileSync(README, 'utf8'), block));
}

function releaseReadme(m, wasm, html) {
  const i = m.metadata;
  return [
    `# ${i.title} ${i.gameVersion} — release`,
    '',
    '| File | What it is |',
    '|---|---|',
    `| **\`${html.file}\`** | The whole game in one self-contained page. **Double-click it to play** — no server, no internet, nothing else needed. Its "Download Arena .wasm" button hands out the entrant below, byte for byte. |`,
    `| **\`${wasm.file}\`** | The Jungle Arena entrant: one WebAssembly Component implementing \`jungle:arena/competitor@1.0.0\` (\`jungle.wit\`). The only file to upload to the Arena. |`,
    '| `SHA256.txt` | Both files\' SHA-256, for `sha256sum -c SHA256.txt`. |',
    '| `manifest.json` | The entrant\'s `info()`, size, hash and the admission results this build passed. |',
    '| `jungle.wit`, `types/` | The contract it implements, and the TypeScript declarations jco generates for a host. |',
    '',
    '## Identity and hashes',
    '',
    ...identityRows(i, wasm, html),
    `| Runtime | ${cell(i.runtime)} |`,
    '',
    `Check the files are intact: \`sha256sum -c SHA256.txt\` (macOS/Linux), or`,
    `\`certutil -hashfile ${wasm.file} SHA256\` (Windows) must print the SHA-256 above.`,
    '',
    '## Test it locally',
    '',
    'From the repository root:',
    '',
    '| | |',
    '|---|---|',
    `| **Just play** | Double-click \`${html.file}\`. |`,
    '| **Everything, one step** | `npm start` — or double-click `test-local.cmd` on Windows. Builds if needed, refreshes this folder, verifies the entrant in the terminal, then opens the game and the conformance host (which plays this exact `.wasm` against the fixture in both colours) in your browser. |',
    '| Terminal only | `npm run verify` — the Arena\'s 7 admission checks, determinism, and three full matches (as Red, as Blue, against itself) on the `.wasm`. |',
    '| Any other entrant | `npm run verify -- path/to/other.wasm`, or pick it in the conformance host. |',
    '',
    '## Upload it to the Arena',
    '',
    `1. Open https://jungle-leaderboard.pages.dev/arena/upload/ and choose \`${wasm.file}\`.`,
    '2. Wait for every admission stage to pass (it shows the metadata, the rules',
    '   compatibility and both opening frames).',
    '3. Pick **Play in left seat** or **Play in right seat**.',
    '',
    'Strength and release evidence: `docs/RELEASE.md` and `rust/STRENGTH.md`.',
    '',
  ].join('\n');
}

if (isMain(import.meta.url)) {
  makeRelease({ build: !process.argv.includes('--no-build') }).then((r) => {
    console.log(`\nrelease/${r.html.file}`);
    console.log(`  ${n(r.html.bytes)} bytes  sha256 ${r.html.sha}  the whole game in one file: double-click to play`);
    console.log(`release/${r.manifest.file}`);
    console.log(`  ${n(r.size)} bytes  sha256 ${r.sha}  the Arena entrant`);
    console.log('\nrelease/SHA256.txt and the README.md release block updated');
    console.log('next: double-click release/index.html, or `npm run verify` (terminal), or `npm start` (browser)');
  }).catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
