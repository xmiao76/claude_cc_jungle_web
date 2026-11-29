// Load a Jungle Arena entrant -- a WebAssembly Component -- into JavaScript.
//
// Works the same in Node and in the browser. The caller passes a `toolkit`:
//
//   generate(bytes, opts)  -> { files: [[path, Uint8Array]], imports, exports }
//                             (jco-transpile's `./component` generate)
//   importModule(source)   -> module namespace for generated JS source
//
// Transpilation uses `instantiation: async`, so the generated module exports an
// `instantiate(getCoreModule, imports)` and every call builds a *fresh*
// component instance. That is what isolates the two seats when one file plays
// both, as the Arena does: importing the module twice would not.

export const DISPLAY_IMPORT = 'jungle:arena/display';
export const FRAME_WIDTH = 448;
export const FRAME_HEIGHT = 576;
export const FRAME_BYTES = FRAME_WIDTH * FRAME_HEIGHT * 4;

const now = () => (globalThis.performance ?? Date).now();

export async function transpileEntrant(bytes, toolkit, { name = 'entrant' } = {}) {
  const started = now();
  const out = await toolkit.generate(bytes, {
    name,
    instantiation: { tag: 'async' },
    noTypescript: false,
    map: [],
  });
  const transpileMs = now() - started;
  const files = new Map(out.files);
  const jsSource = new TextDecoder().decode(files.get(`${name}.js`));
  const cores = new Map();
  for (const [path, data] of files) {
    if (path.endsWith('.wasm')) cores.set(path, await WebAssembly.compile(data));
  }
  const module = await toolkit.importModule(jsSource);
  if (typeof module.instantiate !== 'function') {
    throw new Error('transpiled module has no instantiate()');
  }
  return {
    name,
    files,
    imports: out.imports,
    exports: out.exports,
    transpileMs,
    jsSource,
    cores,
    module,
  };
}

/** Interface type declarations jco generated, keyed by path, for contract diffs. */
export function interfaceTypes(entrant) {
  const out = {};
  for (const [path, data] of entrant.files) {
    if (path.startsWith('interfaces/') && path.endsWith('.d.ts')) {
      out[path] = new TextDecoder().decode(data);
    }
  }
  return out;
}

/**
 * A fresh component instance whose only import is `display.present`.
 * Returns the `game` interface: { info, init, chooseMove, render }.
 */
export async function instantiateEntrant(entrant, present) {
  const getCoreModule = (path) => {
    const m = entrant.cores.get(path)
      ?? [...entrant.cores].find(([k]) => k.endsWith(path) || path.endsWith(k))?.[1];
    if (!m) throw new Error(`entrant asked for unknown core module ${path}`);
    return m;
  };
  const display = { present };
  const root = await entrant.module.instantiate(getCoreModule, {
    [DISPLAY_IMPORT]: display,
    [`${DISPLAY_IMPORT}@1.0.0`]: display,
  });
  const game = root.game ?? root['jungle:arena/game@1.0.0'];
  if (!game) throw new Error('component does not export jungle:arena/game');
  return game;
}

/** A `present` that records frames, for tests and the smoke check. */
export function frameRecorder() {
  const frames = [];
  const present = (width, height, rgba) => {
    // Copy: the view may alias the component's linear memory.
    frames.push({ width, height, rgba: Uint8Array.from(rgba) });
  };
  return { frames, present };
}

export function frameProblem(frame) {
  if (!frame) return 'no frame was presented';
  if (frame.width !== FRAME_WIDTH || frame.height !== FRAME_HEIGHT) {
    return `frame is ${frame.width}x${frame.height}, expected ${FRAME_WIDTH}x${FRAME_HEIGHT}`;
  }
  if (frame.rgba.length !== FRAME_BYTES) {
    return `frame has ${frame.rgba.length} bytes, expected ${FRAME_BYTES}`;
  }
  return null;
}

export async function sha256Hex(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
