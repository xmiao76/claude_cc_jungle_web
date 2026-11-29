// The single-file build's replacement for public/js/resources.js.
//
// tools/build-single.mjs inlines every file the page needs into the HTML:
//   <script type="application/json" id="jungle-embed">  {path: {type, b64}}
//   <script type="text/plain" id="jungle-worker-src">   the engine worker,
//                                                        glue and wasm included
// and bundles the page with this module in place of resources.js, so the same
// paths resolve to inlined data instead of network requests. Nothing is
// fetched from disk, which browsers forbid for pages opened from file://.
//
// The engine runs in a Web Worker started from that inlined source wherever
// the browser allows a worker from a blob: URL on a file:// page. Where it
// does not -- the constructor throws, the worker errors or says nothing at
// all, or the engine fails to start inside it -- the very same source runs on
// the page's main thread behind a worker-shaped object, so the game stays
// fully playable (the board waits while the AI thinks, at most a second a
// move). `?engine=main-thread` forces that path. `engineMode()` says which one
// is running; the menu shows it. tests/js/single-engine.test.mjs drives every
// path with a fake Worker.

const embedText = (id) => document.getElementById(id).textContent;
const embed = JSON.parse(embedText('jungle-embed'));

export const embedded = true;

/** How long a new worker has to say anything at all before we give up on it. */
const WORKER_START_MS = 5_000;

function bytesOf(path) {
  const f = embed[path];
  if (!f) return null;
  const bin = atob(f.b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, type: f.type };
}

export function assetUrl(path) {
  const f = embed[path];
  return f ? `data:${f.type};base64,${f.b64}` : path;
}

export async function fetchResource(path) {
  const found = bytesOf(path);
  if (!found) return new Response(`${path} is not embedded in this file`, { status: 404 });
  return new Response(found.bytes, {
    status: 200,
    headers: { 'content-type': found.type, 'content-length': String(found.bytes.length) },
  });
}

function forcedMainThread() {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('engine') === 'main-thread';
  } catch {
    return false;
  }
}

/** 'worker' or 'main-thread': where the engine is running (or will run). */
let mode = forcedMainThread() ? 'main-thread' : 'worker';

export function engineMode() {
  return mode;
}

// -- the main-thread engine ---------------------------------------------------

/**
 * The worker source evaluated once on this thread, with a stand-in for the
 * worker's `self`. It keeps one engine instance for the page's lifetime: a
 * restart (undo during a search) hands out a new handle over the same
 * instance, and the client always follows a restart with `new_game` and
 * `replay`, so nothing carries over that should not.
 */
let runtime = null;

function mainThreadRuntime() {
  if (runtime) return runtime;
  let listener = () => {};
  const self = {
    onmessage: null,
    // Replies arrive asynchronously, as a worker's would.
    postMessage: (data) => setTimeout(() => listener({ data }), 0),
  };
  const importScripts = () => {
    throw new Error('the single-file engine has nothing to import');
  };
  // The worker source assigns self.onmessage, defines its wasm-bindgen glue as
  // function-local bindings, and reads its wasm bytes from self.
  // eslint-disable-next-line no-new-func
  new Function('self', 'importScripts', embedText('jungle-worker-src'))(self, importScripts);
  runtime = { self, listen: (fn) => { listener = fn; } };
  return runtime;
}

/** A worker-shaped handle over the main-thread engine. Throws if it cannot start. */
function mainThreadEngine() {
  const rt = mainThreadRuntime();
  mode = 'main-thread';
  const handle = {
    onmessage: null,
    onerror: null,
    dead: false,
    postMessage(data) {
      if (handle.dead) return;
      setTimeout(() => { if (!handle.dead) rt.self.onmessage?.({ data }); }, 0);
    },
    terminate() { handle.dead = true; },
  };
  rt.listen((ev) => { if (!handle.dead) handle.onmessage?.(ev); });
  return handle;
}

// -- the worker, with the fallback --------------------------------------------

let workerUrl = null;

/**
 * A worker-shaped handle that starts a real Worker and keeps every message it
 * is sent until that worker has answered `init` successfully. Before then it
 * switches to the main-thread engine -- replaying those messages there -- if
 * the Worker constructor throws, the worker errors, the worker has said
 * nothing at all after `startMs`, or its `init` reply is an error (the engine
 * would not start inside it). Nothing about the abandoned attempt reaches the
 * client. If the main-thread engine cannot start either, that is reported:
 * thrown from the constructor, or later through `onerror`.
 */
export class EngineHandle {
  constructor({ startMs = WORKER_START_MS } = {}) {
    this.onmessage = null;
    this.onerror = null;
    this._sent = [];
    this._initIds = new Set();
    this._target = null;
    this._trying = null;
    this._heard = false;
    this._dead = false;
    let worker;
    try {
      // One blob URL, reused when the worker is restarted.
      workerUrl ??= URL.createObjectURL(new Blob([embedText('jungle-worker-src')], { type: 'text/javascript' }));
      worker = new Worker(workerUrl);
    } catch {
      const failure = this._fallBack(null);
      if (failure) throw failure; // nothing to report to yet: the caller sees it
      return;
    }
    this._trying = worker;
    worker.onmessage = (ev) => this._fromWorker(worker, ev);
    worker.onerror = (ev) => {
      if (this._dead) return;
      if (this._target === worker) {
        this.onerror?.(ev);
      } else if (this._trying === worker) {
        ev?.preventDefault?.();
        this._fallBack(worker);
      }
    };
    this._timer = setTimeout(() => {
      if (!this._heard && this._trying === worker) this._fallBack(worker);
    }, startMs);
  }

  _fromWorker(worker, ev) {
    // A worker we already gave up on, or a handle that was terminated.
    if (this._dead || (this._trying !== worker && this._target !== worker)) return;
    this._heard = true;
    clearTimeout(this._timer);
    const msg = ev.data;
    if (!this._target && msg && this._initIds.has(msg.id)) {
      if (!msg.ok) {
        this._fallBack(worker);
        return;
      }
      this._target = worker;
      this._sent = [];
      mode = 'worker';
    }
    this.onmessage?.(ev);
  }

  /** Switch to the main-thread engine. Returns the error if that cannot start. */
  _fallBack(worker) {
    if (this._dead || this._target) return null;
    clearTimeout(this._timer);
    this._trying = null;
    try { worker?.terminate(); } catch { /* already gone */ }
    let engine;
    try {
      engine = mainThreadEngine();
    } catch (e) {
      const failure = new Error(`the engine cannot start in this browser: ${e?.message ?? e}`);
      this.onerror?.({ message: failure.message });
      return failure;
    }
    engine.onmessage = (ev) => { if (!this._dead) this.onmessage?.(ev); };
    engine.onerror = (ev) => { if (!this._dead) this.onerror?.(ev); };
    this._target = engine;
    for (const data of this._sent) engine.postMessage(data);
    this._sent = [];
    return null;
  }

  postMessage(data) {
    if (this._dead) return;
    if (this._target) {
      this._target.postMessage(data);
      return;
    }
    this._sent.push(data);
    if (data?.type === 'init') this._initIds.add(data.id);
    this._trying?.postMessage(data);
  }

  terminate() {
    this._dead = true;
    clearTimeout(this._timer);
    this._target?.terminate();
    if (this._trying && this._trying !== this._target) this._trying.terminate();
  }
}

export function createEngineWorker() {
  return mode === 'main-thread' ? mainThreadEngine() : new EngineHandle();
}

/** Tests only: forget the engine mode, the main-thread instance and the blob URL. */
export function resetEngineForTests() {
  mode = forcedMainThread() ? 'main-thread' : 'worker';
  runtime = null;
  workerUrl = null;
}
