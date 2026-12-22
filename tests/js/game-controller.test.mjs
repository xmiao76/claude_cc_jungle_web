// The game controller against a scripted fake engine: first-mover choices,
// stale replies after New game / Menu / Undo, undo while the AI is thinking,
// and the AI-vs-AI loop. No DOM, no worker, no wasm.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  GameController, MOVE_TIME_LIMIT_MS, REASON_TEXT, REPLY_RESERVE_MS, describeResult,
} from '../../public/js/game-controller.js';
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
    aiArgs: [], // what each aiMove call was given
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
    aiMove(opts) {
      calls.push(['aiMove']);
      e.aiArgs.push(opts);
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

function controller(engine, schedule = () => {}, now = undefined) {
  const seen = { states: [], overs: [], fatals: [] };
  const c = new GameController({
    engine,
    schedule,
    ...(now ? { now } : {}),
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
  // Both desktop-jungle-v2 draws read as sentences, never as wire words.
  assert.deepEqual(describeResult(s(null, 'repetition'), 'hva', 'red'),
    { title: 'Draw', sub: 'the same position occurred three times' });
  assert.deepEqual(describeResult(s(null, 'no-capture'), 'ava', 'red'),
    { title: 'Draw', sub: '100 plies without a capture' });
  for (const reason of ['den', 'elimination', 'immobilization', 'repetition', 'no-capture']) {
    assert.ok(REASON_TEXT[reason], `no text for ${reason}`);
  }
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

// -- the AI's one second (jungle_prompt.md, "AI thinking time") ---------------

/** A wall clock the test moves by hand. */
function fakeClock(t = 10_000) {
  const clock = { t, now: () => clock.t };
  return clock;
}

test('the AI gets one second from its request, minus the reply reserve', async () => {
  assert.equal(MOVE_TIME_LIMIT_MS, 1000);
  // More than the worst stall measured (233 ms), and most of the second left.
  assert.ok(REPLY_RESERVE_MS > 233 && REPLY_RESERVE_MS < 350);
  const e = fakeEngine();
  const clock = fakeClock();
  const { c } = controller(e, () => {}, clock.now);
  await c.startGame({ mode: 'hva', difficulty: 2, firstSide: 'red', humanSide: 'blue' });
  assert.deepEqual(e.aiArgs, [{ deadline: 10_000 + MOVE_TIME_LIMIT_MS - REPLY_RESERVE_MS }]);
  clock.t += 930;
  e.releaseAi();
  await tick();
  assert.deepEqual(c.aiLatencies, [930]);
});

test('the second is measured from each request, also after a human move', async () => {
  const e = fakeEngine();
  const clock = fakeClock(50_000);
  const { c } = controller(e, () => {}, clock.now);
  await c.startGame({ mode: 'hva', difficulty: 2, firstSide: 'red', humanSide: 'red' });
  assert.deepEqual(e.aiArgs, []);
  clock.t = 61_000;
  await c.humanMove({ fc: 6, fr: 6, tc: 6, tr: 5 });
  assert.deepEqual(e.aiArgs, [{ deadline: 61_000 + MOVE_TIME_LIMIT_MS - REPLY_RESERVE_MS }]);
});

test('AI vs AI: every move gets its own deadline and latency', async () => {
  const e = fakeEngine();
  const clock = fakeClock(0);
  const queue = [];
  const { c } = controller(e, (fn) => queue.push(fn), clock.now);
  await c.startGame({ mode: 'ava', difficulty: 2, firstSide: 'red' });
  clock.t = 400;
  e.releaseAi();
  await tick();
  clock.t = 1_000; // the next request goes out after the between-moves pause
  queue.shift()();
  clock.t = 1_990;
  e.releaseAi();
  await tick();
  const budget = MOVE_TIME_LIMIT_MS - REPLY_RESERVE_MS;
  assert.deepEqual(e.aiArgs, [{ deadline: budget }, { deadline: 1_000 + budget }]);
  assert.deepEqual(c.aiLatencies, [400, 990]);
  // A new game starts a new record.
  await c.startGame({ mode: 'hva', firstSide: 'red', humanSide: 'red' });
  assert.deepEqual(c.aiLatencies, []);
});

test('every level gets the same second; the node-budget test path has no clock', async () => {
  for (const difficulty of [0, 1, 2]) {
    const e = fakeEngine();
    const { c } = controller(e, () => {}, fakeClock(1_000).now);
    await c.startGame({ mode: 'hva', difficulty, firstSide: 'red', humanSide: 'blue' });
    assert.deepEqual(e.aiArgs, [{ deadline: 1_000 + MOVE_TIME_LIMIT_MS - REPLY_RESERVE_MS }]);
  }
  const e = fakeEngine();
  const { c } = controller(e, () => {}, fakeClock().now);
  c.nodeBudget = { nodes: 20_000, seed: 7 };
  await c.startGame({ mode: 'hva', firstSide: 'red', humanSide: 'blue' });
  assert.deepEqual(e.calls.at(-2), ['aiMoveNodes', 20_000, 7]);
  assert.deepEqual(e.aiArgs, [undefined]);
});

/** AI vs AI, move after move: each `late` is how long after its deadline the reply lands. */
async function playedLate(lates) {
  const e = fakeEngine();
  const clock = fakeClock(0);
  const queue = [];
  const { c } = controller(e, (fn) => queue.push(fn), clock.now);
  await c.startGame({ mode: 'ava', difficulty: 2, firstSide: 'red' });
  const reserves = [];
  for (const late of lates) {
    const { deadline } = e.aiArgs.at(-1);
    reserves.push(clock.t + MOVE_TIME_LIMIT_MS - deadline);
    clock.t = deadline + late;
    e.releaseAi();
    await tick();
    queue.shift()();
  }
  return reserves;
}

test('late replies make the next searches stop earlier, and calm ones undo it', async () => {
  // Usual lateness is well inside the reserve and changes nothing.
  const usual = REPLY_RESERVE_MS;
  assert.deepEqual(await playedLate([10, 20, 15, 5]), [usual, usual, usual, usual]);
  // One reply 180 ms late: the following moves leave twice that.
  const reserves = await playedLate([180, 10, 10, 10, 10, 10, 10, 10, 10, 10]);
  assert.deepEqual(reserves.slice(0, 3), [usual, 360, 360]);
  assert.equal(reserves.at(-1), usual);
  // However late, most of the second still goes to the search.
  assert.deepEqual((await playedLate([700, 0])), [usual, 400]);
});

test('a move found before its deadline says nothing about lateness', async () => {
  const reserves = await playedLate([180, -500, -500, -500, -500, -500, -500, -500, -500, -500]);
  assert.equal(reserves.at(-1), 360);
});
