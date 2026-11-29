// The jco toolkit for Node: the same `generate` (jco-transpile's `./component`)
// the browser conformance host and the Arena's upload page run, so Node tests
// exercise the exact transpilation path a browser does.

import * as component from '@bytecodealliance/jco-transpile/component';
import * as wasmTools from '@bytecodealliance/jco-transpile/wasm-tools';

let ready;

export async function nodeToolkit() {
  ready ??= component.$init;
  await ready;
  return {
    generate: (bytes, opts) => component.callBindgen(() => component.generate(bytes, opts)),
    componentWit: (bytes) => wasmTools.componentWit(bytes),
    componentNew: (core) => wasmTools.componentNew(core),
    componentEmbed: (opts) => wasmTools.componentEmbed(opts),
    // A data: URL gives each distinct source its own module; `instantiate()`
    // then makes as many independent component instances as asked for.
    importModule: (source) =>
      import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`),
  };
}
