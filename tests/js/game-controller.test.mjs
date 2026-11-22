// The game controller against a scripted fake engine: first-mover choices,
// stale replies after New game / Menu / Undo, undo while the AI is thinking,
// and the AI-vs-AI loop. No DOM, no worker, no wasm.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GameController, describeResult } from '../../public/js/game-controller.js';
import { CancelledError } from '../../public/js/worker-client.js';

const tick = () => new Promise((r) => setImmediate(r));

function state(overrides = {}) {
  return {
    turn: 'red', firstSide: 'red', plyCount: 0, noCapturePlies: 0, terminal: false, winner: null,
    legalMoves: [{ fc: 6, fr: 6, tc: 6, tr: 5, captured: 0 }], moves: [], history: [],
    captured: { red: [], blue: [] }, board: [],
    ...overrides,
  };
}

/** A fake engine whose AI replies the test releases by hand. */
function fakeEngine() {
  const calls = [];
  const ai = []; // pending AI calls: { resolve, reject }
  let game = state();
  const e = {
    calls,
    ai,
    pendingCount: 0,
    restarts: 0,
    async restart() {
      e.restarts++;
      for (const p of ai.splice(0)) p.reject(new CancelledError());
      e.pendingCount = 0;
    },
    async newGame(difficulty, firstSide) {
      calls.push(['newGame', difficulty, firstSide]);
      game = state({ turn: firstSide, firstSide });
      return { state: game };
    },
    async applyMove(fc, fr, tc, tr) {
      calls.push(['applyMove', fc, fr, tc, tr]);
      game = state({ turn: game.turn === 'red' ? 'blue' : 'red', firstSide: game.firstSide,
        plyCount: game.plyCount + 1, moves: [...game.moves, [fr * 7 + fc, tr * 7 + tc]] });
      return { move: { fc, fr, tc, tr, captured: 0 }, moverPid: 1, state: game };
    },
    aiMove() {
      calls.push(['aiMove']);
      e.pendingCount = 1;
      return new Promise((resolve, reject) => ai.push({ resolve, reject }));
    },
    aiMoveNodes(nodes, seed) {
      calls.push(['aiMoveNodes', nodes, seed]);
      return e.aiMove();
    },
    async undo(side) {
      calls.push(['undo', side]);
      game = state({ turn: side, firstSide: game.firstSide, plyCount: Math.max(0, game.plyCount - 2) });
      return { state: game };
    },
    async replay(moves) {
      calls.push(['replay', moves]);
      game = state({ turn: moves.length % 2 ? 'blue' : 'red', plyCount: moves.length });
      return { applied: moves.length, state: game };
    },
    /** Release the oldest AI call with a move for the side to move. */
    releaseAi(extra = {}) {
      const p = ai.shift();
      e.pendingCount = ai.length;
      game = state({ turn: game.turn === 'red' ? 'blue' : 'red', firstSide: game.firstSide,
        plyCount: game.plyCount + 1, moves: [...game.moves, [0, 1]], ...extra });
      p.resolve({ move: { fc: 0, fr: 0, tc: 1, tr: 0, captured: 0 }, moverPid: -7, state: game, search: { depth: 4 } });
    },
  };
  return e;
}

function controller(engine, schedule = () => {}) {
  const seen = { states: [], overs: [], fatals: [] };
  const c = new GameController({
    engine,
    schedule,
    view: {
      onState: (s) => seen.states.push(s),
      onGameOver: (r) => seen.overs.push(r),
      onFatal: (m) => seen.fatals.push(m),
    },
  });
  return { c, seen };
}

test('human first: Red moves first and the human plays Red, so no AI call', async () => {
  const e = fakeEngine();
  const { c } = controller(e);
  await c.startGame({ mode: 'hva', firstSide: 'red', humanSide: 'red' });
  assert.deepEqual(e.calls, [['newGame', 1, 'red']]);
  assert.equal(c.humanToMove, true);
  assert.equal(c.aiThinking, false);
});

test('AI first: Red moves first and the human plays Blue, so the AI opens', async () => {
  const e = fakeEngine();
  const { c } = controller(e);
  await c.startGame({ mode: 'hva', firstSide: 'red', humanSide: 'blue' });
  assert.deepEqual(e.calls.at(-1), ['aiMove']);
  assert.equal(c.aiThinking, true);
  assert.equal(c.humanToMove, false);
  e.releaseAi();
  await tick();
  assert.equal(c.state.turn, 'blue');
  assert.equal(c.humanToMove, true);
});

test('Blue first with a Blue human: the human opens', async () => {
  const e = fakeEngine();
  const { c } = controller(e);
  await c.startGame({ mode: 'hva', firstSide: 'blue', humanSide: 'blue' });
  assert.deepEqual(e.calls, [['newGame', 1, 'blue']]);
  assert.equal(c.state.turn, 'blue');
  assert.equal(c.humanToMove, true);
});

test('Blue first with a Red human: the AI opens as Blue', async () => {
  const e = fakeEngine();
  const { c } = controller(e);
  await c.startGame({ mode: 'hva', firstSide: 'blue', humanSide: 'red' });
  assert.deepEqual(e.calls.at(-1), ['aiMove']);
  assert.equal(c.aiSide, 'blue');
});

test('a stale AI reply after New game is dropped', async () => {
  const e = fakeEngine();
  const { c, seen } = controller(e);
  await c.startGame({ mode: 'hva', humanSide: 'blue' }); // AI thinking
  const before = seen.states.length;
  await c.startGame({ mode: 'hva', humanSide: 'red' }); // cancels it
  assert.equal(e.restarts, 1, 'the running search was cancelled by restarting the worker');
  assert.equal(seen.states.length, before + 1, 'only the new game state arrived');
  assert.equal(c.state.turn, 'red');
  assert.equal(c.aiThinking, false);
  assert.deepEqual(seen.fatals, []);
});

test('undo while the AI is thinking cancels the search and restores the game', async () => {
  const e = fakeEngine();
  const { c, seen } = controller(e);
  await c.startGame({ mode: 'hva', firstSide: 'red', humanSide: 'red' });
  await c.humanMove({ fc: 6, fr: 6, tc: 6, tr: 5 });
  assert.equal(c.aiThinking, true);
  assert.equal(c.canUndo, true, 'undo is allowed during thought');
  await c.undo();
  assert.equal(e.restarts, 1);
  const names = e.calls.map((x) => x[0]);
  assert.deepEqual(names.slice(-3), ['newGame', 'replay', 'undo']);
  assert.deepEqual(e.calls.at(-2), ['replay', [[6, 6, 6, 5]]], 'the game is restored move for move');
  assert.deepEqual(e.calls.at(-1), ['undo', 'red']);
  assert.equal(c.state.turn, 'red');
  assert.equal(c.aiThinking, false);
  assert.deepEqual(seen.fatals, [], 'the cancelled search is not an error');
});

test('undo is unavailable in AI vs AI and before the human has moved', async () => {
  const e = fakeEngine();
  const { c } = controller(e);
  await c.startGame({ mode: 'hva', humanSide: 'red' });
  assert.equal(c.canUndo, false, 'nothing to undo yet');
  await c.startGame({ mode: 'ava' });
  assert.equal(c.canUndo, false);
  assert.equal(await c.undo(), false);
});

test('human input is refused when it is not the human\'s turn', async () => {
  const e = fakeEngine();
  const { c } = controller(e);
  await c.startGame({ mode: 'hva', humanSide: 'blue' }); // AI to move
  assert.equal(await c.humanMove({ fc: 6, fr: 6, tc: 6, tr: 5 }), false);
  assert.equal(e.calls.filter((x) => x[0] === 'applyMove').length, 0);
});

test('illegal human moves never reach the engine', async () => {
  const e = fakeEngine();
  const { c } = controller(e);
  await c.startGame({ mode: 'hva', humanSide: 'red' });
  assert.equal(await c.humanMove({ fc: 0, fr: 0, tc: 6, tr: 8 }), false);
  assert.equal(e.calls.filter((x) => x[0] === 'applyMove').length, 0);
});

test('AI vs AI loops through the scheduler, pauses, and stops on leave', async () => {
  const e = fakeEngine();
  const queue = [];
  const { c } = controller(e, (fn) => queue.push(fn));
  await c.startGame({ mode: 'ava', avaSpeed: 'fast' });
  assert.equal(c.aiThinking, true);
  e.releaseAi();
  await tick();
  assert.equal(queue.length, 1, 'the next move is scheduled');
  queue.shift()();
  assert.equal(e.ai.length, 1);
  c.togglePause();
  e.releaseAi();
  await tick();
  queue.shift()?.();
  assert.equal(e.ai.length, 0, 'paused: no new request');
  c.togglePause();
  assert.equal(e.ai.length, 1, 'resumed');
  c.leave();
  await tick();
  assert.equal(e.ai.length, 0, 'leaving cancels the search');
});

test('node-budget hook makes the AI deterministic', async () => {
  const e = fakeEngine();
  const { c } = controller(e);
  c.nodeBudget = { nodes: 2000, seed: 7 };
  await c.startGame({ mode: 'hva', humanSide: 'blue' });
  assert.deepEqual(e.calls.at(-2), ['aiMoveNodes', 2000, 7]);
});

test('game over is reported once, with the result described', async () => {
  const e = fakeEngine();
  const { c, seen } = controller(e);
  await c.startGame({ mode: 'hva', humanSide: 'blue' });
  e.releaseAi({ terminal: true, winner: { side: 'red', reason: 'den' }, legalMoves: [] });
  await tick();
  assert.equal(seen.overs.length, 1);
  assert.equal(seen.overs[0].title, 'The AI wins');
  assert.match(seen.overs[0].sub, /Red reached the enemy den/);
});

test('describeResult covers draws, both sides and every reason', () => {
  const s = (side, reason) => ({ winner: { side, reason } });
  assert.equal(describeResult(s(null, 'no-capture'), 'hva', 'red').title, 'Draw');
  assert.equal(describeResult(s('red', 'elimination'), 'hva', 'red').title, 'You win!');
  assert.equal(describeResult(s('blue', 'immobilization'), 'ava', 'red').title, 'Blue wins');
  assert.equal(describeResult({ winner: null }, 'hva', 'red'), null);
});

// -- regressions from review ------------------------------------------------

/** The real EngineClient around a fake Worker whose `init` the test releases. */
async function clientWithSlowInit() {
  const { EngineClient } = await import('../../public/js/worker-client.js');
  const workers = [];
  const create = () => {
    const w = {
      sent: [],
      onmessage: null,
      postMessage(msg) {
        w.sent.push(msg);
        // Everything but init answers at once; init waits for the test.
        if (msg.type === 'init') return;
        const data = msg.type === 'ai_move' ? null : { state: state({ turn: msg.payload?.firstSide ?? 'red' }) };
        if (msg.type === 'ai_move') return; // a search that never ends
        queueMicrotask(() => w.onmessage({ data: { id: msg.id, ok: true, data } }));
      },
      terminate() { w.terminated = true; },
      releaseInit() {
        const m = w.sent.find((x) => x.type === 'init');
        w.onmessage({ data: { id: m.id, ok: true, data: {} } });
      },
    };
    workers.push(w);
    return w;
  };
  const client = new EngineClient({ createWorker: create, timeoutMs: 5_000 });
  const ready = client.init(); // the app's boot does this
  workers[0].releaseInit();
  await ready;
  return { client, workers };
}

test('Menu during AI vs AI, then a quick Start, is not an error', async () => {
  const { client, workers } = await clientWithSlowInit();
  const { c, seen } = controller(client);
  c.startGame({ mode: 'ava' });
  await tick();
  assert.equal(c.aiThinking, true);
  c.leave(); // restart #1: init pending
  const starting = c.startGame({ mode: 'hva', humanSide: 'red' }); // must not restart again
  await tick();
  assert.equal(workers.length, 2, 'one restart, not two');
  workers[1].releaseInit();
  await starting;
  assert.deepEqual(seen.fatals, []);
  assert.equal(c.state.turn, 'red');
  assert.equal(c.humanToMove, true);
});

test('no input on the old board while a new game is being set up', async () => {
  const { client, workers } = await clientWithSlowInit();
  const { c } = controller(client);
  c.startGame({ mode: 'hva', humanSide: 'blue' }); // AI (red) starts thinking
  await tick();
  assert.equal(c.aiThinking, true);
  const starting = c.startGame({ mode: 'hva', humanSide: 'red' });
  await tick();
  assert.equal(c.humanToMove, false, 'busy while the worker restarts');
  assert.equal(await c.humanMove({ fc: 6, fr: 6, tc: 6, tr: 5 }), false);
  workers[1].releaseInit();
  await starting;
  assert.equal(c.humanToMove, true);
});
