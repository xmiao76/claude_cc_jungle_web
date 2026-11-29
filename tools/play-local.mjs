#!/usr/bin/env node
// The easiest local test: one command does everything.
//
//   npm start                  (or double-click test-local.cmd on Windows)
//   npm start -- --rebuild     force a full rebuild first
//   npm start -- --no-verify   skip the terminal checks
//   npm start -- --no-open     do not open a browser
//
//   1. Builds the project if it has never been built (or with --rebuild).
//   2. Refreshes release/ with the final single .wasm.
//   3. Verifies that exact file in the terminal: the Arena's 7 admission
//      checks, determinism, and three full matches.
//   4. Starts the local server and opens two browser tabs:
//        - the game, to play against the AI;
//        - the conformance host, which loads release/<file> and plays it
//          against the fixture opponent in both colours, the way the Arena does.
//   Ctrl+C stops the server.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeRelease } from './release.mjs';
import { startServer } from './serve.mjs';
import { defaultEntrant, verify } from './verify-release.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 8788;
const args = new Set(process.argv.slice(2));

function openBrowser(url) {
  // rundll32 hands the URL to the default browser without cmd.exe re-parsing
  // its `&`; macOS and Linux have their own openers.
  const [cmd, argv] = process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]]
      : ['xdg-open', [url]];
  try {
    spawn(cmd, argv, { stdio: 'ignore', detached: true }).unref();
  } catch {
    console.log(`(open ${url} in your browser)`);
  }
}

async function serverAlreadyUp() {
  try {
    const r = await fetch(`http://localhost:${PORT}/arena/manifest.json`, { signal: AbortSignal.timeout(1000) });
    return r.ok;
  } catch {
    return false;
  }
}

async function main() {
  const built = existsSync(join(ROOT, 'public', 'arena', 'manifest.json'))
    && existsSync(join(ROOT, 'public', 'wasm', 'jungle_wasm_bg.wasm'))
    && existsSync(join(ROOT, 'public', 'conformance', 'vendor', 'jco', 'dist', 'jco.js'))
    && existsSync(join(ROOT, 'rust', 'target', 'release', process.platform === 'win32' ? 'jungle.exe' : 'jungle'));
  const rebuild = args.has('--rebuild') || !built;
  if (rebuild) console.log(built ? 'Rebuilding everything…' : 'First run: building everything (a few minutes the first time)…');
  const release = await makeRelease({ build: rebuild });
  console.log(`\nrelease/${release.manifest.file}  sha256 ${release.sha}`);
  console.log(`release/${basename(release.single.path)}  (the whole game in one file: double-click to play offline)`);

  if (!args.has('--no-verify')) {
    const result = await verify(defaultEntrant());
    if (!result.ok) {
      console.error('\nVerification failed — the browser pages will still open so you can look.');
    }
  }

  const up = await serverAlreadyUp();
  if (!up) await startServer(PORT);
  const base = `http://localhost:${PORT}`;
  const host = `${base}/conformance/?a=/release/${release.manifest.file}&auto=both`;
  console.log(`\nGame:              ${base}/`);
  console.log(`Conformance host:  ${host}`);
  console.log('  (plays release/ against the fixture as Red and as Blue; pick any other .wasm there too)');
  if (!args.has('--no-open')) {
    openBrowser(`${base}/`);
    openBrowser(host);
  }
  if (up) {
    console.log('\n(A server was already running on this port; reusing it.)');
  } else {
    console.log('\nServer running. Press Ctrl+C to stop.');
  }
}

main().catch((e) => {
  console.error(e?.message ?? e);
  process.exit(1);
});
