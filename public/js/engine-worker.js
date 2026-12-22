// Engine Web Worker: hosts the Rust engine compiled to WebAssembly, so the UI
// thread never blocks while the AI thinks. Classic worker (importScripts) for
// broad browser support, which is why the module is built with wasm-pack's
// `--target no-modules`.
//
// The engine bytes are fetched here with streamed progress, so the loading
// screen can show a real percentage, then handed to wasm-bindgen.
//
// A search cannot be interrupted from outside -- the worker is busy -- so the
// page cancels one by terminating this worker and starting a fresh one, which
// restores the game with `replay`. The engine this worker compiles goes back
// with its `init` reply, and the page hands it to the next worker, which then
// starts at once. That is what makes undo and "new game" quick while the AI is
// thinking.

'use strict';

let api = null; // the wasm_bindgen exports
let initPromise = null;

function post(msg) { self.postMessage(msg); }
function progress(stage, loaded = 0, total = 0) { post({ type: 'progress', stage, loaded, total }); }

async function fetchWithProgress(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const total = Number(res.headers.get('content-length')) || 0;
  if (!res.body || !res.body.getReader) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.length;
    progress('engine-download', loaded, total);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
  return bytes;
}

/** Download (or decode) and compile the engine. */
async function compileEngine() {
  let bytes;
  if (typeof self.JUNGLE_WASM_BASE64 === 'string') {
    // Single-file build (tools/build-single.mjs): the wasm-bindgen glue and the
    // engine bytes are inlined into this worker's own source, so there is
    // nothing to fetch -- which is what lets the game run from file://.
    progress('engine-download', 1, 1);
    bytes = Uint8Array.from(atob(self.JUNGLE_WASM_BASE64), (c) => c.charCodeAt(0));
  } else {
    progress('engine-download');
    bytes = await fetchWithProgress(new URL('../wasm/jungle_wasm_bg.wasm', self.location).href);
  }
  progress('engine-compile');
  return WebAssembly.compile(bytes);
}

/** `compiled`: the engine an earlier worker compiled, if there was one. */
async function initEngine(compiled) {
  // The single-file build has the wasm-bindgen glue in this very source.
  if (typeof self.JUNGLE_WASM_BASE64 !== 'string') {
    importScripts(new URL('../wasm/jungle_wasm.js', self.location).href);
  }
  const module = compiled ?? await compileEngine();
  // `wasm_bindgen` is the global the no-modules build defines.
  await wasm_bindgen({ module_or_path: module });
  // Turn a Rust panic into a console error with a stack, rather than the bare
  // "unreachable executed" a release build would otherwise surface.
  wasm_bindgen.start();
  api = wasm_bindgen;
  return { info: JSON.parse(api.engineInfo()).data, module };
}

/** Reply to `init`, with the compiled engine where the browser can send one. */
function postReady(id, { info, module }) {
  try {
    post({ id, ok: true, data: info, module });
  } catch {
    post({ id, ok: true, data: info });
  }
}

/**
 * What is left of the move's second when the request reaches this worker: the
 * shell set the deadline when it asked (Date.now() is the same clock on both
 * sides), so time spent queued behind a restart or a replay is already spent.
 * No deadline: undefined, and the engine takes its full second.
 */
function searchBudgetMs(deadline) {
  if (!Number.isFinite(deadline)) return undefined;
  return Math.max(1, Math.floor(deadline - Date.now()));
}

// Bridge calls: every engine function returns the JSON envelope string.
function callApi(type, payload) {
  switch (type) {
    case 'new_game':
      return api.newGame(payload.difficulty, payload.firstSide);
    case 'apply_move':
      return api.applyMove(payload.fc, payload.fr, payload.tc, payload.tr);
    case 'ai_move':
      return api.aiMove(searchBudgetMs(payload.deadline));
    case 'ai_move_nodes':
      return api.aiMoveNodes(payload.nodes, payload.seed >>> 0);
    case 'undo':
      return api.undoForHuman(payload.humanSide);
    case 'get_state':
      return api.getState();
    case 'replay':
      return api.replayMoves(JSON.stringify(payload.moves));
    default:
      throw new Error(`unknown message type: ${type}`);
  }
}

self.onmessage = async (ev) => {
  const { id, type, payload } = ev.data;
  try {
    if (type === 'init') {
      initPromise = initPromise || initEngine(payload?.module);
      postReady(id, await initPromise);
      return;
    }
    if (!api) throw new Error('engine not initialized');
    const envelope = JSON.parse(callApi(type, payload));
    if (envelope.ok) post({ id, ok: true, data: envelope.data });
    else post({ id, ok: false, error: envelope.error });
  } catch (err) {
    post({ id, ok: false, error: String((err && err.message) || err) });
  }
};
