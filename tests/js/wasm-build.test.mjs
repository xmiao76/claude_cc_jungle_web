// The flags shared by the wasm builds, and the check that no build output
// names the machine it was made on.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { assertNoHomePath, wasmBuildEnv } from '../../tools/lib/wasm-build.mjs';

/** The flags as cargo will read them: one per item. */
const flagsOf = (env) => env.CARGO_ENCODED_RUSTFLAGS.split('\x1f');

test('wasm builds use SIMD and hide the checkout and cargo folders', () => {
  const env = wasmBuildEnv('/work/game', { CARGO_HOME: '/people/ann/.cargo', PATH: '/bin' });
  assert.equal(env.PATH, '/bin');
  assert.deepEqual(flagsOf(env), [
    '-Ctarget-feature=+simd128',
    '--remap-path-prefix=/work/game=/jungle',
    '--remap-path-prefix=/people/ann/.cargo=/cargo',
  ]);
});

test('a folder name with spaces stays inside its one flag', () => {
  const env = wasmBuildEnv('C:\\my games\\jungle', { CARGO_HOME: 'C:\\Users\\Ann Lee\\.cargo' });
  assert.deepEqual(flagsOf(env).slice(1), [
    '--remap-path-prefix=C:\\my games\\jungle=/jungle',
    '--remap-path-prefix=C:\\Users\\Ann Lee\\.cargo=/cargo',
  ]);
});

test('flags already set for the target are kept', () => {
  const env = wasmBuildEnv('/g', { CARGO_HOME: '/c', CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS: '-C  debuginfo=1' });
  assert.deepEqual(flagsOf(env).slice(0, 3), ['-C', 'debuginfo=1', '-Ctarget-feature=+simd128']);
});

test('a home path in a build output is refused, with either slash', () => {
  const home = 'C:\\Users\\ann';
  const refuse = (text) => assert.throws(() => assertNoHomePath(Buffer.from(text), 'x.wasm', home), /x\.wasm contains a path/);
  refuse('\0asm C:\\Users\\ann\\.cargo\\registry\\lib.rs');
  refuse('\0asm C:/Users/ann/.cargo/registry/lib.rs');
  assertNoHomePath(Buffer.from('\0asm /cargo/registry/lib.rs'), 'x.wasm', home);
});

test('the built site engine names no home folder', (t) => {
  const built = new URL('../../public/wasm/jungle_wasm_bg.wasm', import.meta.url);
  if (!existsSync(built)) return t.skip('not built');
  assertNoHomePath(readFileSync(built), 'jungle_wasm_bg.wasm');
});
