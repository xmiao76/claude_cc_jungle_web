#!/usr/bin/env node
// Build an Arena component from a Rust crate, check it, and write it out.
//
//   node tools/package-component.mjs                 # the release entrant
//   node tools/package-component.mjs --fixture       # the conformance fixture
//
// Steps:
//   1. cargo build -p <crate> --target wasm32-unknown-unknown --profile arena,
//      per package so jungle-wasm's js-sys clock can never be unified in, with
//      absolute paths remapped so panic locations do not embed this machine.
//   2. The core module's imports must be exactly `display.present`: rustc
//      links with --allow-undefined, so a stray symbol would silently become
//      an `env` import that the Arena rejects.
//   3. jco-transpile's componentNew wraps it into a component.
//   4. The full admission checklist (public/conformance/lib/admission.mjs)
//      runs against the finished bytes, including a WIT/type comparison with
//      a component built from wit/jungle.wit alone.
//   5. Outputs: the .wasm, its .sha256, and for the release a manifest.json
//      (info(), size, SHA-256, admission results), the WIT and host types.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { nodeToolkit } from './lib/node-toolkit.mjs';
import { admit, referenceContract } from '../public/conformance/lib/admission.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUST = join(ROOT, 'rust');
const WIT = join(ROOT, 'wit', 'jungle.wit');
const ENTRANT_ID = 'claude';

const fixture = process.argv.includes('--fixture');
const target = fixture
  ? { crate: 'jungle-fixture', artifact: 'jungle_fixture.wasm', dir: join(ROOT, 'public', 'conformance', 'fixture'), stem: 'jungle-fixture' }
  : { crate: 'jungle-arena', artifact: 'jungle_arena.wasm', dir: join(ROOT, 'public', 'arena'), stem: `jungle-${ENTRANT_ID}` };

function build() {
  const cargoHome = process.env.CARGO_HOME ?? join(homedir(), '.cargo');
  const remap = [
    `--remap-path-prefix=${ROOT}=/jungle`,
    `--remap-path-prefix=${cargoHome}=/cargo`,
  ].join(' ');
  const env = {
    ...process.env,
    // Target-only flags: build scripts and proc-macros (host) are unaffected.
    CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS:
      [process.env.CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS, remap].filter(Boolean).join(' '),
  };
  const r = spawnSync(
    'cargo',
    ['build', '-p', target.crate, '--target', 'wasm32-unknown-unknown', '--profile', 'arena', '--locked'],
    { cwd: RUST, env, stdio: 'inherit' },
  );
  if (r.status !== 0) throw new Error(`cargo build failed (${r.status})`);
  return readFileSync(join(RUST, 'target', 'wasm32-unknown-unknown', 'arena', target.artifact));
}

async function checkCoreImports(core) {
  const imports = WebAssembly.Module.imports(await WebAssembly.compile(core));
  const ok = imports.length === 1
    && imports[0].module === 'jungle:arena/display@1.0.0'
    && imports[0].name === 'present'
    && imports[0].kind === 'function';
  if (!ok) {
    throw new Error(`core module imports must be exactly display.present, got ${JSON.stringify(imports)}`);
  }
}

async function main() {
  const core = build();
  await checkCoreImports(core);
  const toolkit = await nodeToolkit();
  const component = await toolkit.componentNew(core);
  const witSource = readFileSync(WIT, 'utf8');
  const reference = await referenceContract(toolkit, witSource);
  const report = await admit(component, toolkit, { reference, log: (l) => console.log(`  ${l}`) });
  if (!report.ok) throw new Error(`admission failed at #${report.failed.n} ${report.failed.name}: ${report.failed.reason}`);

  const version = report.metadata.gameVersion;
  const file = `${target.stem}-${version}.wasm`;
  mkdirSync(target.dir, { recursive: true });
  // One version per directory: public/ is deployed as it stands, and an older
  // entrant left beside the manifest would be published under a stale name.
  for (const old of readdirSync(target.dir)) {
    if (old.startsWith(`${target.stem}-`) && /\.wasm(\.sha256)?$/.test(old) && !old.startsWith(file)) {
      rmSync(join(target.dir, old));
    }
  }
  writeFileSync(join(target.dir, file), component);
  writeFileSync(join(target.dir, `${file}.sha256`), `${report.sha256}  ${file}\n`);

  if (!fixture) {
    const manifest = {
      file,
      size: component.length,
      sha256: report.sha256,
      metadata: report.metadata,
      world: report.wit,
      admission: report.checks.map(({ n, name, ok, detail }) => ({ n, name, ok, detail })),
      arena: {
        upload: 'https://jungle-leaderboard.pages.dev/arena/upload/',
        play: 'https://jungle-leaderboard.pages.dev/arena/',
      },
    };
    writeFileSync(join(target.dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    copyFileSync(WIT, join(target.dir, 'jungle.wit'));
    const typesDir = join(target.dir, 'types');
    for (const [path, text] of Object.entries(reference.types)) {
      const out = join(typesDir, path.replace(/^interfaces\//, ''));
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, text);
    }
  }
  console.log(`\n${relative(ROOT, join(target.dir, file))}`);
  console.log(`  ${component.length} bytes  sha256 ${report.sha256}`);
  console.log(`  ${report.metadata.title} ${version} (${report.metadata.runtime})`);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
