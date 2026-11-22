#!/usr/bin/env node
// Bundle jco-transpile 0.24.0 for the browser conformance host.
//
// Output (gitignored, rebuilt by `npm run build`):
//   public/conformance/vendor/jco/dist/jco.js    the bundled ES module
//   public/conformance/vendor/jco/vendor/*.wasm  jco's own core modules
//   public/conformance/vendor/jco/LICENSE        Apache-2.0 WITH LLVM-exception
//
// jco locates its core modules with `new URL('../vendor/<file>', import.meta.url)`.
// esbuild leaves those expressions alone, so the bundle sits in `dist/` and the
// modules in a sibling `vendor/`, where the same relative URLs resolve.

import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const JCO = join(ROOT, 'node_modules', '@bytecodealliance', 'jco-transpile');
const OUT = join(ROOT, 'public', 'conformance', 'vendor', 'jco');

rmSync(OUT, { recursive: true, force: true });
await build({
  entryPoints: [join(ROOT, 'tools', 'conformance', 'jco-browser.mjs')],
  outfile: join(OUT, 'dist', 'jco.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  // Node-only paths behind runtime checks; never taken in a browser.
  external: ['node:*'],
  logLevel: 'warning',
  legalComments: 'linked',
});
mkdirSync(join(OUT, 'vendor'), { recursive: true });
for (const f of readdirSync(join(JCO, 'vendor'))) {
  if (f.endsWith('.wasm')) copyFileSync(join(JCO, 'vendor', f), join(OUT, 'vendor', f));
}
copyFileSync(join(JCO, 'LICENSE'), join(OUT, 'LICENSE'));
console.log(`bundled jco-transpile for the browser into ${OUT}`);
