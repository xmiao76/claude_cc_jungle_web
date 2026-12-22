// EngineClient's request plumbing, with a fake Worker: ids match replies to
// requests (out-of-order replies included), restart() cancels everything
// pending, and a reply to a cancelled request is dropped.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CancelledError, EngineClient } from '../../public/js/worker-client.js';

function fakeWorkerFactory() {
  const workers = [];
  const create = () => {
    const w = {
      sent: [],
      terminated: false,
      onmessage: null,
      onerror: null,
      postMessage(msg) { w.sent.push(msg); },
      terminate() { w.terminated = true; },
      reply(id, data, ok = true) { w.onmessage({ data: ok ? { id, ok, data } : { id, ok, error: data } }); },
    };
    workers.push(w);
    return w;
  };
  return { workers, create };
}

test('replies are matched to requests by id, in any order', async () => {
  const f = fakeWorkerFactory();
  const c = new EngineClient({ createWorker: f.create });
  const a = c.newGame(1, 'red');
  const b = c.getState();
  const [w] = f.workers;
  assert.deepEqual(w.sent.map((m) => m.type), ['new_game', 'get_state']);
  assert.deepEqual(w.sent[0].payload, { difficulty: 1, firstSide: 'red' });
  const [idA, idB] = w.sent.map((m) => m.id);
  assert.notEqual(idA, idB);
  w.reply(idB, { which: 'b' });
  w.reply(idA, { which: 'a' });
  assert.deepEqual(await a, { which: 'a' });
  assert.deepEqual(await b, { which: 'b' });
  assert.equal(c.pendingCount, 0);
});

test('engine errors reject only their own request', async () => {
  const f = fakeWorkerFactory();
  const c = new EngineClient({ createWorker: f.create });
  const a = c.applyMove(0, 0, 9, 9);
  const b = c.getState();
  const [w] = f.workers;
  w.reply(w.sent[0].id, 'illegal move', false);
  w.reply(w.sent[1].id, { fine: true });
  await assert.rejects(a, /illegal move/);
  assert.deepEqual(await b, { fine: true });
});

test('restart cancels pending calls, ignores their late replies, and boots a new worker', async () => {
  const f = fakeWorkerFactory();
  const c = new EngineClient({ createWorker: f.create });
  const search = c.aiMove();
  const old = f.workers[0];
  const restarting = c.restart();
  await assert.rejects(search, CancelledError);
  assert.equal(old.terminated, true);
  assert.equal(f.workers.length, 2);
  const fresh = f.workers[1];
  assert.equal(fresh.sent[0].type, 'init');
  fresh.reply(fresh.sent[0].id, { engineVersion: 'x' });
  await restarting;
  // The old worker's reply for the cancelled search arrives late: dropped.
  old.onmessage({ data: { id: old.sent[0].id, ok: true, data: {} } });
  assert.equal(c.pendingCount, 0);
  // New requests get fresh ids that never collide with the cancelled one.
  c.getState();
  assert.ok(fresh.sent.at(-1).id > old.sent[0].id);
});

test('progress messages are forwarded, not treated as replies', async () => {
  const f = fakeWorkerFactory();
  const seen = [];
  const c = new EngineClient({ createWorker: f.create, onProgress: (p) => seen.push(p) });
  const init = c.init();
  const [w] = f.workers;
  w.onmessage({ data: { type: 'progress', stage: 'engine-download', loaded: 10, total: 100 } });
  w.reply(w.sent[0].id, { title: 'Claude-Opus-5.5 · ClaudeCode' });
  assert.deepEqual(await init, { title: 'Claude-Opus-5.5 · ClaudeCode' });
  assert.deepEqual(seen, [{ type: 'progress', stage: 'engine-download', loaded: 10, total: 100 }]);
});

test('calls time out instead of hanging forever', async (t) => {
  // The client's own timer lets Node exit (it is unref'd), and Node 22 then
  // does so before it fires. This one keeps the test alive until it has.
  const keepAlive = setInterval(() => {}, 1_000);
  t.after(() => clearInterval(keepAlive));
  const f = fakeWorkerFactory();
  const c = new EngineClient({ createWorker: f.create, timeoutMs: 20 });
  await assert.rejects(c.getState(), /timed out/);
});

test('aiMove sends the deadline the controller set', async () => {
  const f = fakeWorkerFactory();
  const c = new EngineClient({ createWorker: f.create });
  const w = f.workers[0];
  const search = c.aiMove({ deadline: 1_234_567 });
  const sent = w.sent.at(-1);
  assert.equal(sent.type, 'ai_move');
  assert.deepEqual(sent.payload, { deadline: 1_234_567 });
  w.reply(sent.id, { move: null });
  assert.deepEqual(await search, { move: null });
  // Without one, the engine takes its own full second.
  c.aiMove();
  assert.deepEqual(w.sent.at(-1).payload, { deadline: undefined });
});

test('a restarted worker is handed the engine the first one compiled', async () => {
  const f = fakeWorkerFactory();
  const c = new EngineClient({ createWorker: f.create });
  const booted = c.init();
  const [first] = f.workers;
  assert.deepEqual(first.sent[0].payload, {}); // nothing to hand over yet
  const module = { compiled: true };
  first.onmessage({ data: { id: first.sent[0].id, ok: true, data: { engine: 'x' }, module } });
  assert.deepEqual(await booted, { engine: 'x' }); // and the caller sees only its reply

  const restarted = c.restart();
  const second = f.workers[1];
  assert.equal(second.sent[0].type, 'init');
  assert.equal(second.sent[0].payload.module, module);
  second.reply(second.sent[0].id, { engine: 'x' });
  await restarted;
});
