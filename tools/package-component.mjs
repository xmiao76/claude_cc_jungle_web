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
//      a component built from wit/jungle.wit alone. Our own builds must match
//      the current contract, not the legacy 9-field one the Arena also admits.
//   5. Outputs: the .wasm, its .sha256, and for the release a manifest.json
//      (info(), size, SHA-256, admission results), the WITs and host types.
//      The release is named from its own info() by the brief's rule
//      (tools/lib/identity.mjs): `<model>-<code-agent>[-<platform>]-<v>.wasm`.

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { nodeToolkit } from './lib/node-toolkit.mjs';
import { CURRENT_WIT, LEGACY_WIT, referenceContracts } from './lib/contracts.mjs';
import { releaseFileName } from './lib/identity.mjs';
import { admit, CONTRACT_CURRENT } from '../public/conformance/lib/admission.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUST = join(ROOT, 'rust');
const WIT = join(ROOT, CURRENT_WIT);
/** Published beside jungle.wit, for the browser host's legacy admission. */
export const LEGACY_WIT_NAME = 'jungle-9-field.wit';

const fixture = process.argv.includes('--fixture');
const target = fixture
  ? {
    crate: 'jungle-fixture',
    artifact: 'jungle_fixture.wasm',
    dir: join(ROOT, 'public', 'conformance', 'fixture'),
    // The fixture is a test opponent, not a release: a fixed name.
    fileFor: (meta) => `jungle-fixture-${meta.gameVersion}.wasm`,
  }
  : {
    crate: 'jungle-arena',
    artifact: 'jungle_arena.wasm',
    dir: join(ROOT, 'public', 'arena'),
    fileFor: releaseFileName,
  };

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
  const references = await referenceContracts(toolkit, ROOT);
  const report = await admit(component, toolkit, { references, log: (l) => console.log(`  ${l}`) });
  if (!report.ok) throw new Error(`admission failed at #${report.failed.n} ${report.failed.name}: ${report.failed.reason}`);
  if (report.contract !== CONTRACT_CURRENT) {
    throw new Error(`built against the ${report.contract} contract, not wit/jungle.wit`);
  }

  const version = report.metadata.gameVersion;
  const file = target.fileFor(report.metadata);
  mkdirSync(target.dir, { recursive: true });
  // One entrant per directory: public/ is deployed as it stands, and an older
  // entrant left beside the manifest would be published under a stale name.
  for (const old of readdirSync(target.dir)) {
    if (/\.wasm(\.sha256)?$/.test(old) && old !== file && old !== `${file}.sha256`) {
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
      // Without the timings (#5, #7): the manifest is embedded in the
      // single-file game, which must rebuild byte for byte.
      admission: report.checks.map(({ n, name, ok, detail }) => ({
        n, name, ok, detail: detail.replace(/\b\d+ ms(, )?/g, '').trim(),
      })),
      arena: {
        upload: 'https://jungle-leaderboard.pages.dev/arena/upload/',
        play: 'https://jungle-leaderboard.pages.dev/arena/',
      },
    };
    writeFileSync(join(target.dir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
    copyFileSync(WIT, join(target.dir, 'jungle.wit'));
    copyFileSync(join(ROOT, LEGACY_WIT), join(target.dir, LEGACY_WIT_NAME));
    const typesDir = join(target.dir, 'types');
    rmSync(typesDir, { recursive: true, force: true });
    for (const [path, text] of Object.entries(references[0].types)) {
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
