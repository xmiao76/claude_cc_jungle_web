#!/usr/bin/env node
// One command, both release outputs, from a clean checkout:
//
//   npm run build
//
//   1. art check       the committed pictures were drawn from tools/art/ as it is
//   2. site engine     wasm-pack -> public/wasm/ (jungle-wasm, wasm-bindgen)
//   3. Arena entrant   public/arena/<model>-<code-agent>[-<platform>]-<version>.wasm + manifest
//   4. fixture         public/conformance/fixture/jungle-fixture-1.0.0.wasm
//   5. host bundle     public/conformance/vendor/jco/ (jco-transpile for browsers)
//   6. native CLI      rust/target/release/jungle (parity tests: choose, walk)
//
// Afterwards `public/` is the complete static site, ready for `npm run deploy`.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoHomePath, wasmBuildEnv } from './lib/wasm-build.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv.slice(2);

function run(label, cmd, args, cwd = ROOT, env = process.env) {
  if (only.length && !only.includes(label)) return false;
  console.log(`\n== ${label}: ${cmd} ${args.join(' ')}`);
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit', shell: false });
  if (r.error) throw r.error;
  if (r.status !== 0) {
    console.error(`\n${label} failed (exit ${r.status})`);
    process.exit(r.status ?? 1);
  }
  console.log(`== ${label}: ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return true;
}

// The workspace version is the release version, and the workspace repository
// is the `github-url` info() reports; package.json must agree on both.
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const cargo = readFileSync(join(ROOT, 'rust', 'Cargo.toml'), 'utf8');
const workspacePackage = cargo.match(/\[workspace\.package\]([^[]*)/)?.[1] ?? '';
const workspaceField = (name) => workspacePackage.match(new RegExp(String.raw`^${name}\s*=\s*"([^"]+)"`, 'm'))?.[1];
const workspaceVersion = workspaceField('version');
if (workspaceVersion !== pkg.version) {
  console.error(`version mismatch: rust/Cargo.toml ${workspaceVersion} vs package.json ${pkg.version}`);
  process.exit(1);
}
const workspaceRepository = workspaceField('repository');
if (!workspaceRepository || workspaceRepository !== pkg.repository?.url) {
  console.error(`repository mismatch: rust/Cargo.toml ${workspaceRepository} vs package.json ${pkg.repository?.url}`);
  process.exit(1);
}

const node = process.execPath;
run('art', node, ['tools/build-art.mjs', '--check']);
const siteBuilt = run('site', 'wasm-pack', [
  'build', '--release', '--target', 'no-modules', '--no-pack', '--no-typescript',
  '--out-dir', '../../../public/wasm',
], join(ROOT, 'rust', 'crates', 'jungle-wasm'), wasmBuildEnv(ROOT));
if (siteBuilt) {
  const name = 'jungle_wasm_bg.wasm';
  assertNoHomePath(readFileSync(join(ROOT, 'public', 'wasm', name)), name);
}
run('arena', node, ['tools/package-component.mjs']);
run('fixture', node, ['tools/package-component.mjs', '--fixture']);
run('host', node, ['tools/build-conformance.mjs']);
run('cli', 'cargo', ['build', '--release', '--locked', '-p', 'jungle-cli'], join(ROOT, 'rust'));
console.log(`\nbuilt ${pkg.version}: public/ is the site, public/arena/ the Arena entrant`);
