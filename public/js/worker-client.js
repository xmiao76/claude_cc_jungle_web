// Promise-based client for the engine worker.
//
// Requests carry ids and replies are matched by id, so an answer can never be
// delivered to the wrong caller. `restart()` terminates the worker -- the only
// way to stop a search in progress -- rejects everything pending with a
// `CancelledError`, and boots a fresh worker; the caller restores the game
// with `newGame` + `replay`. The first worker sends back the engine it
// compiled, and its successors are handed that, so a restart neither
// downloads nor compiles anything.
//
// The worker is created through an injectable factory so the request/response
// plumbing is unit-testable in Node (tests/js/worker-client.test.mjs).

import { createEngineWorker } from './resources.js';

export class CancelledError extends Error {
  constructor(message = 'engine call cancelled') {
    super(message);
    this.name = 'CancelledError';
  }
}

const defaultFactory = () => createEngineWorker();

export class EngineClient {
  constructor({ onProgress, createWorker = defaultFactory, timeoutMs = 120_000 } = {}) {
    this._createWorker = createWorker;
    this._onProgress = onProgress || (() => {});
    this._timeoutMs = timeoutMs;
    this._nextId = 1;
    this._pending = new Map();
    this._engineModule = null; // a compiled WebAssembly.Module
    this._spawn();
  }

  _spawn() {
    this._worker = this._createWorker();
    this._worker.onmessage = (ev) => this._onMessage(ev.data);
    this._worker.onerror = (ev) => this._failAll(new Error(ev.message || 'worker error'));
  }

  _onMessage(msg) {
    if (msg.type === 'progress') {
      this._onProgress(msg);
      return;
    }
    const pending = this._pending.get(msg.id);
    if (!pending) return; // a reply to a cancelled request: drop it
    this._pending.delete(msg.id);
    if (msg.module) this._engineModule = msg.module;
    if (msg.ok) pending.resolve(msg.data);
    else pending.reject(new Error(msg.error || 'engine error'));
  }

  _failAll(error) {
    for (const { reject } of this._pending.values()) reject(error);
    this._pending.clear();
  }

  get pendingCount() {
    return this._pending.size;
  }

  _call(type, payload = {}, timeoutMs = this._timeoutMs) {
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`engine call '${type}' timed out`));
      }, timeoutMs);
      // Node (the unit tests) only: a pending timeout must not keep the
      // process alive. Browsers return a number and skip this.
      timer?.unref?.();
      this._pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      });
      this._worker.postMessage({ id, type, payload });
    });
  }

  /**
   * Stop whatever the worker is doing and boot a fresh one. While a restart
   * is still booting, asking again returns the same restart: the new worker
   * is idle, so there is nothing to cancel, and terminating it again would
   * only reject its own `init`.
   */
  restart() {
    if (this._restarting) return this._restarting;
    this._worker.terminate();
    this._failAll(new CancelledError());
    this._spawn();
    this._restarting = this.init().finally(() => { this._restarting = null; });
    return this._restarting;
  }

  get restarting() {
    return this._restarting ?? null;
  }

  init() {
    return this._call('init', this._engineModule ? { module: this._engineModule } : {}, 180_000);
  }
  newGame(difficulty, firstSide) { return this._call('new_game', { difficulty, firstSide }); }
  applyMove(fc, fr, tc, tr) { return this._call('apply_move', { fc, fr, tc, tr }); }
  /**
   * Search and play a move. `deadline` is a wall-clock time (Date.now()
   * milliseconds, shared by page and worker) by which the search must stop;
   * without one the engine takes its full second.
   */
  aiMove({ deadline } = {}) { return this._call('ai_move', { deadline }); }
  aiMoveNodes(nodes, seed) { return this._call('ai_move_nodes', { nodes, seed }); }
  undo(humanSide) { return this._call('undo', { humanSide }); }
  getState() { return this._call('get_state'); }
  replay(moves) { return this._call('replay', { moves }); }
}
