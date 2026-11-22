#!/usr/bin/env node
// Put the final release files in ./release.
//
//   npm run release                 build everything, then assemble release/
//   npm run release -- --no-build   assemble from what the last build produced
//
// release/ then holds the two final files:
//   * jungle-claude-<version>.wasm -- the Arena entrant, the one file to upload,
//     with its SHA-256, its manifest (info() and admission results) and the WIT;
//   * claude-jungle-<version>.html -- the whole game in one self-contained page:
//     double-click it to play, no server (tools/build-single.mjs);
// and a README with how to test and upload. Older versions are removed, so
// there is never a doubt which files are the release.

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildSingle } from './build-single.mjs';
import { isMain } from './lib/is-main.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ARENA = join(ROOT, 'public', 'arena');
const RELEASE = join(ROOT, 'release');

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
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== manifest.sha256) throw new Error(`${manifest.file} hashes to ${sha}, manifest says ${manifest.sha256}`);

  mkdirSync(RELEASE, { recursive: true });
  for (const f of readdirSync(RELEASE)) {
    if (/^jungle-.*\.wasm(\.sha256)?$/.test(f) && !f.startsWith(manifest.file)) rmSync(join(RELEASE, f));
  }
  copyFileSync(source, join(RELEASE, manifest.file));
  writeFileSync(join(RELEASE, `${manifest.file}.sha256`), `${sha}  ${manifest.file}\n`);
  copyFileSync(join(ARENA, 'manifest.json'), join(RELEASE, 'manifest.json'));
  copyFileSync(join(ROOT, 'wit', 'jungle.wit'), join(RELEASE, 'jungle.wit'));
  const single = await buildSingle({ outDir: RELEASE });
  writeFileSync(join(RELEASE, 'README.md'), readme(manifest, sha, bytes.length, single));
  return { file: join(RELEASE, manifest.file), manifest, sha, size: bytes.length, single };
}

function readme(m, sha, size, single) {
  const i = m.metadata;
  const html = basename(single.path);
  const n = (x) => x.toLocaleString('en-US');
  return [
    `# ${i.title} ${i.gameVersion} — release`,
    '',
    '| File | What it is |',
    '|---|---|',
    `| **\`${html}\`** | The whole game in one self-contained page (${n(single.bytes)} bytes). **Double-click it to play** — no server, no internet, nothing else needed. Its "Download Arena .wasm" button hands out the entrant below. |`,
    `| **\`${m.file}\`** | The Jungle Arena entrant: one WebAssembly Component implementing \`jungle:arena/competitor@1.0.0\` (\`jungle.wit\`). The only file to upload to the Arena. |`,
    '',
    '## The Arena entrant',
    '',
    '| | |',
    '|---|---|',
    `| Size | ${n(size)} bytes |`,
    `| SHA-256 | \`${sha}\` |`,
    `| Title / version | ${i.title} ${i.gameVersion} |`,
    `| Model / code agent | ${i.model} / ${i.codeAgent} |`,
    `| Source code | ${i.githubUrl} |`,
    `| Engine | ${i.engineVersion} |`,
    `| Runtime | ${i.runtime} |`,
    `| Rules | ${i.rulesId} (\`${i.rulesDigest}\`) |`,
    '',
    `Check the file is intact: \`certutil -hashfile ${m.file} SHA256\` (Windows) or`,
    `\`sha256sum ${m.file}\` (macOS/Linux) must print the SHA-256 above.`,
    '',
    '## Test it locally',
    '',
    'From the repository root:',
    '',
    '| | |',
    '|---|---|',
    `| **Just play** | Double-click \`${html}\`. |`,
    '| **Everything, one step** | `npm start` — or double-click `test-local.cmd` on Windows. Builds if needed, refreshes this folder, verifies the entrant in the terminal, then opens the game and the conformance host (which plays this exact `.wasm` against the fixture in both colours) in your browser. |',
    '| Terminal only | `npm run verify` — the Arena\'s 7 admission checks, determinism, and three full matches (as Red, as Blue, against itself) on the `.wasm`. |',
    '| Any other entrant | `npm run verify -- path/to/other.wasm`, or pick it in the conformance host. |',
    '',
    '## Upload it to the Arena',
    '',
    `1. Open https://jungle-leaderboard.pages.dev/arena/upload/ and choose \`${m.file}\`.`,
    '2. Wait for every admission stage to pass (it shows the metadata, the rules',
    '   compatibility and both opening frames).',
    '3. Pick **Play in left seat** or **Play in right seat**.',
    '',
    '`manifest.json` records the admission results this build passed; `jungle.wit`',
    'is the contract it implements.',
    '',
  ].join('\n');
}

if (isMain(import.meta.url)) {
  makeRelease({ build: !process.argv.includes('--no-build') }).then((r) => {
    console.log(`\nrelease/${basename(r.single.path)}`);
    console.log(`  ${r.single.bytes.toLocaleString('en-US')} bytes  the whole game in one file: double-click to play`);
    console.log(`release/${r.manifest.file}`);
    console.log(`  ${r.size.toLocaleString('en-US')} bytes  sha256 ${r.sha}  the Arena entrant`);
    console.log('\nnext: double-click the .html, or `npm run verify` (terminal), or `npm start` (browser)');
  }).catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
