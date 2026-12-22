// How every WebAssembly build here is compiled, and what it must not carry.

import { homedir } from 'node:os';
import { join } from 'node:path';

const TARGET_FLAGS = 'CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_RUSTFLAGS';
/** What cargo puts between the flags of CARGO_ENCODED_RUSTFLAGS. */
const FLAG_SEPARATOR = '\x1f';

/**
 * The environment for a wasm32 cargo or wasm-pack build. Panic messages name
 * source files, and by their full path for crates outside the workspace;
 * remapped, they do not tell who built the file or where.
 *
 * The flags go in cargo's encoded variable because the plain ones are split at
 * every space, and folder names may have some. It replaces RUSTFLAGS and
 * rust/.cargo/config.toml's flags, so SIMD is named again. Build scripts and
 * proc-macros (host) are unaffected.
 */
export function wasmBuildEnv(root, env = process.env) {
  const cargoHome = env.CARGO_HOME ?? join(homedir(), '.cargo');
  const flags = [
    ...(env[TARGET_FLAGS] ?? '').split(/\s+/).filter(Boolean),
    '-Ctarget-feature=+simd128',
    `--remap-path-prefix=${root}=/jungle`,
    `--remap-path-prefix=${cargoHome}=/cargo`,
  ];
  return { ...env, CARGO_ENCODED_RUSTFLAGS: flags.join(FLAG_SEPARATOR) };
}

/** Throws if a build output names a folder of the person who built it. */
export function assertNoHomePath(bytes, label, home = homedir()) {
  const text = Buffer.from(bytes).toString('latin1');
  const needle = Buffer.from(home, 'utf8').toString('latin1');
  if (text.includes(needle) || text.includes(needle.replaceAll('\\', '/'))) {
    throw new Error(`${label} contains a path under this machine's home folder`);
  }
}
