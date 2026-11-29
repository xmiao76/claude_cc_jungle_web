// The single-file build's engine handle (tools/single/resources-embedded.js),
// driven with a fake Worker: every way a browser can refuse the engine worker
// must end with the same engine answering on the main thread, and nothing of
// the failed attempt may reach the client.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// A stand-in for the page: the embedded files and the engine's source. The
// "engine" answers init with a progress message and an ok reply, and echoes
// every other call -- enough to see who answered.
const MAIN_THREAD_ENGINE = `
  self.onmessage = (ev) => {
    const { id, type } = ev.data;
    if (type === 'init') {
      self.postMessage({ type: 'progress', stage: 'engine-compile' });
      self.postMessage({ id, ok: true, data: { where: 'main-thread' } });
    } else {
      self.postMessage({ id, ok: true, data: { where: 'main-thread', type } });
    }
  };`;
let workerSource = MAIN_THREAD_ENGINE;
globalThis.document = {
  getElementById: (id) => ({ textContent: id === 'jungle-embed' ? '{}' : workerSource }),
};
globalThis.location = { search: '' };
URL.createObjectURL = () => 'blob:fake-engine';

/** What the next `new Worker()` does: 'ok' (a controllable fake) or 'throw'. */
let nextWorker = 'ok';
let lastWorker = null;
class FakeWorker {
  constructor(url) {
    if (nextWorker === 'throw') throw new Error('workers from blob: are not allowed here');
    this.url = url;
    this.posted = [];
    this.terminated = false;
    this.onmessage = null;
    this.onerror = null;
    lastWorker = this;
  }
  postMessage(data) { this.posted.push(data); }
  terminate() { this.terminated = true; }
  emit(data) { this.onmessage?.({ data }); }
  fail(message = 'boom') { this.onerror?.({ message, preventDefault() {} }); }
}
globalThis.Worker = FakeWorker;

const { EngineHandle, createEngineWorker, engineMode, resetEngineForTests } = await import(
  '../../tools/single/resources-embedded.js'
);

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
/** Wait for `cond` (timers are coarse on Windows: never assume a few ms is enough). */
async function until(cond, what, ms = 2_000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await tick(5);
  }
}

/** A handle with a client attached: what it receives, and its errors. */
function client(handle) {
  const got = [];
  const errors = [];
  handle.onmessage = (ev) => got.push(ev.data);
  handle.onerror = (ev) => errors.push(ev.message);
  return { handle, got, errors };
}

beforeEach(() => {
  resetEngineForTests();
  workerSource = MAIN_THREAD_ENGINE;
  nextWorker = 'ok';
  lastWorker = null;
});

test('a worker that answers init is adopted, and keeps serving', async () => {
  const c = client(new EngineHandle({ startMs: 50 }));
  c.handle.postMessage({ id: 1, type: 'init' });
  assert.deepEqual(lastWorker.posted, [{ id: 1, type: 'init' }]);
  lastWorker.emit({ type: 'progress', stage: 'engine-download' });
  lastWorker.emit({ id: 1, ok: true, data: { where: 'worker' } });
  c.handle.postMessage({ id: 2, type: 'get_state' });
  assert.deepEqual(lastWorker.posted.at(-1), { id: 2, type: 'get_state' });
  await tick(80); // past the start timer: nothing changes
  assert.equal(engineMode(), 'worker');
  assert.deepEqual(c.got.map((m) => m.data?.where ?? m.type), ['progress', 'worker']);
  // An error after adoption is the worker's own, and the client hears it.
  lastWorker.fail('later trouble');
  assert.deepEqual(c.errors, ['later trouble']);
});

test('a constructor that throws falls back at once', async () => {
  nextWorker = 'throw';
  const c = client(new EngineHandle());
  c.handle.postMessage({ id: 1, type: 'init' });
  await until(() => c.got.some((m) => m.id === 1), 'the init reply');
  assert.equal(engineMode(), 'main-thread');
  assert.deepEqual(c.got.at(-1), { id: 1, ok: true, data: { where: 'main-thread' } });
  assert.deepEqual(c.errors, []);
});

test('a worker that errors before answering falls back, replaying what it was sent', async () => {
  const c = client(new EngineHandle({ startMs: 1_000 }));
  c.handle.postMessage({ id: 1, type: 'init' });
  const tried = lastWorker;
  tried.fail('cannot load');
  c.handle.postMessage({ id: 2, type: 'get_state' });
  await until(() => c.got.some((m) => m.id === 2), 'both replies');
  assert.equal(tried.terminated, true);
  assert.equal(engineMode(), 'main-thread');
  const replies = c.got.filter((m) => m.id);
  assert.deepEqual(replies.map((m) => [m.id, m.data.where]), [[1, 'main-thread'], [2, 'main-thread']]);
  assert.deepEqual(c.errors, [], 'the failed attempt never reaches the client');
});

test('a silent worker is abandoned after the start time', async () => {
  const c = client(new EngineHandle({ startMs: 20 }));
  c.handle.postMessage({ id: 1, type: 'init' });
  const tried = lastWorker;
  await until(() => c.got.some((m) => m.id === 1), 'the init reply');
  assert.equal(tried.terminated, true);
  assert.equal(engineMode(), 'main-thread');
  assert.equal(c.got.at(-1).id, 1);
  // A late answer from the abandoned worker is ignored and changes nothing.
  tried.emit({ id: 1, ok: true, data: { where: 'worker' } });
  assert.equal(engineMode(), 'main-thread');
  assert.equal(c.got.filter((m) => m.data?.where === 'worker').length, 0);
});

test('a worker that starts but cannot start the engine falls back too', async () => {
  const c = client(new EngineHandle({ startMs: 20 }));
  c.handle.postMessage({ id: 1, type: 'init' });
  const tried = lastWorker;
  tried.emit({ type: 'progress', stage: 'engine-download' }); // it runs...
  await tick(60); // ...so the silence timer does not fire
  assert.equal(tried.terminated, false);
  tried.emit({ id: 1, ok: false, error: 'WebAssembly.instantiate failed' });
  await until(() => c.got.some((m) => m.id === 1), 'the init reply');
  assert.equal(tried.terminated, true);
  assert.equal(engineMode(), 'main-thread');
  assert.deepEqual(c.got.filter((m) => m.id === 1), [{ id: 1, ok: true, data: { where: 'main-thread' } }]);
  assert.ok(!c.got.some((m) => m.ok === false), 'the worker\'s failure is not passed on');
});

test('after one fallback, new handles go straight to the main thread', async () => {
  nextWorker = 'throw';
  client(new EngineHandle());
  nextWorker = 'ok';
  lastWorker = null;
  const c = client(createEngineWorker());
  assert.equal(lastWorker, null, 'no second worker is tried');
  c.handle.postMessage({ id: 9, type: 'get_state' });
  await until(() => c.got.length > 0, 'the reply');
  assert.deepEqual(c.got, [{ id: 9, ok: true, data: { where: 'main-thread', type: 'get_state' } }]);
});

test('a terminated handle delivers nothing more', async () => {
  nextWorker = 'throw';
  const c = client(new EngineHandle());
  c.handle.postMessage({ id: 1, type: 'init' });
  c.handle.terminate();
  await tick(60);
  assert.deepEqual(c.got, []);
});

test('when the main thread cannot run the engine either, the failure is reported', async () => {
  workerSource = 'this is not JavaScript (';
  nextWorker = 'throw';
  assert.throws(() => new EngineHandle(), /the engine cannot start in this browser/);
  resetEngineForTests();
  nextWorker = 'ok';
  const c = client(new EngineHandle({ startMs: 1_000 }));
  c.handle.postMessage({ id: 1, type: 'init' });
  lastWorker.fail();
  assert.equal(c.errors.length, 1);
  assert.match(c.errors[0], /the engine cannot start in this browser/);
});
