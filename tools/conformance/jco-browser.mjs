// Browser entry for the conformance host's copy of jco-transpile 0.24.0 -- the
// same transpiler the Arena runs. Bundled by tools/build-conformance.mjs.
export { $init, callBindgen, generate } from '@bytecodealliance/jco-transpile/component';
export { componentEmbed, componentNew, componentWit } from '@bytecodealliance/jco-transpile/wasm-tools';
