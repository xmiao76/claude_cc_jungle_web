// The match runner's verdicts, with scripted seats (no wasm): what forfeits,
// what only marks a board, what is a system error, and when "every revision
// rendered" may be claimed.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  EntrantError, SeatTerminatedError, everyRevisionRendered, runMatch,
} from '../../public/conformance/lib/match.mjs';
import { FRAME_BYTES } from '../../public/conformance/lib/entrant.mjs';

const GOOD = { width: 448, height: 576, rgba: new Uint8Array(FRAME_BYTES) };

/** A seat that plays index 0 and draws a valid frame, with injectable faults. */
function seat({ onChoose, onRender } = {}) {
  const s = {
    dead: false,
    synchronous: false,
    calls: { choose: 0, render: 0 },
    async init() {},
    async chooseMove(snap) {
      if (s.dead) throw new SeatTerminatedError('seat was terminated');
      s.calls.choose++;
      return onChoose ? onChoose(snap, s) : 0;
    },
    async render(snap, flipped, progress) {
      if (s.dead) throw new SeatTerminatedError('seat was terminated');
      s.calls.render++;
      return onRender ? onRender(snap, progress, s) : { presented: 1, frame: GOOD };
    },
    kill() { s.dead = true; },
  };
  return s;
}

const base = { renderDeadlineMs: 40, moveDeadlineMs: 200, progressSteps: [500, 1000], maxRevisions: 12 };

test('a clean match: every revision rendered, no problems', async () => {
  // Both seats always take index 0, which shuttles a piece back and forth: the
  // opening position with Blue to move after Red's first move recurs at
  // revisions 3, 7 and 11, and the third occurrence is a repetition draw.
  const r = await runMatch({ ...base, seats: { red: seat(), blue: seat() } });
  assert.equal(r.final.rev, 11);
  assert.equal(r.final.status, 'drawn');
  assert.equal(r.final.reason, 'repetition');
  assert.equal(r.final.winner, undefined);
  assert.equal(r.error, undefined);
  assert.equal(everyRevisionRendered(r, base.progressSteps), null);
});

test('blue first draws by repetition one revision later', async () => {
  const r = await runMatch({ ...base, firstSide: 'blue', seats: { red: seat(), blue: seat() } });
  assert.equal(r.final.rev, 12);
  assert.equal(r.final.reason, 'repetition');
});

test('strength options: no renders, and runner-played opening plies', async () => {
  const red = seat();
  const blue = seat();
  const openingPlies = [{ src: 42, dst: 35 }, { src: 0, dst: 1 }];
  const r = await runMatch({ ...base, render: false, openingPlies, seats: { red, blue } });
  assert.equal(red.calls.render + blue.calls.render, 0);
  assert.deepEqual(r.final.history.slice(0, 2), openingPlies);
  // The seats only moved from revision 2 on.
  assert.equal(red.calls.choose + blue.calls.choose, r.final.rev - 2);
  assert.equal(r.log.snapshots[2].rev, 2);
  const bad = await runMatch({ ...base, openingPlies: [{ src: 0, dst: 1 }], seats: { red: seat(), blue: seat() } });
  assert.match(bad.error, /illegal move/, 'an illegal opening ply is a host failure');
});

test('a render timeout marks the board and resyncs the seat; it never forfeits', async () => {
  let hung = false;
  const red = seat({
    onRender: (snap) => {
      if (snap.rev === 3 && !hung) { hung = true; return new Promise(() => {}); }
      return { presented: 1, frame: GOOD };
    },
  });
  const fresh = [];
  // Stopped at revision 10, before index-0 play repeats a position a third time.
  const r = await runMatch({
    ...base,
    maxRevisions: 10,
    seats: { red, blue: seat() },
    resync: async (side) => { const s = seat(); fresh.push(side); return s; },
  });
  assert.equal(r.final.status, 'playing', 'the game went on');
  assert.equal(r.final.rev, 10);
  assert.deepEqual(fresh, ['red']);
  assert.equal(r.log.boardProblems.length, 1);
  assert.equal(r.log.boardProblems[0].rev, 3);
  assert.match(everyRevisionRendered(r, base.progressSteps), /board problem at revision 3/);
});

test('without resync a killed seat is a board problem, not a trap', async () => {
  let hung = false;
  const red = seat({
    onRender: (snap) => {
      if (snap.rev === 2 && !hung) { hung = true; return new Promise(() => {}); }
      return { presented: 1, frame: GOOD };
    },
  });
  const r = await runMatch({ ...base, seats: { red, blue: seat() } });
  // Red was terminated at rev 2; its next move then fails as terminated, which
  // is not an entrant fault -- so the match ends as a system error, never as a
  // trap forfeit pinned on Red.
  assert.notEqual(r.final.reason, 'trap');
  assert.notEqual(r.final.status, 'forfeited');
  assert.match(r.error, /system error/);
});

test('bad frames count as problems even when the count adds up', async () => {
  let n = 0;
  const odd = seat({
    onRender: () => {
      n++;
      if (n === 3) return { presented: 2, frame: GOOD };
      if (n === 4) return { presented: 1, frame: { width: 10, height: 10, rgba: new Uint8Array(400) } };
      return { presented: 1, frame: GOOD };
    },
  });
  const r = await runMatch({ ...base, maxRevisions: 4, seats: { red: odd, blue: seat() } });
  assert.ok(r.log.boardProblems.length >= 1);
  assert.notEqual(everyRevisionRendered(r, base.progressSteps), null);
});

test('a trap in choose-move forfeits with reason trap', async () => {
  const blue = seat({ onChoose: () => { throw new EntrantError('unreachable executed'); } });
  const r = await runMatch({ ...base, seats: { red: seat(), blue } });
  assert.equal(r.final.status, 'forfeited');
  assert.equal(r.final.winner, 'red');
  assert.equal(r.final.reason, 'trap');
  assert.equal(r.final.rev, 2, 'one move, then the forfeit bumps rev once');
});

test('a slow move forfeits with reason timeout, and the killed seat still gets a board', async () => {
  const red = seat({ onChoose: () => new Promise(() => {}) });
  const r = await runMatch({ ...base, seats: { red, blue: seat() }, resync: async () => seat() });
  assert.equal(r.final.reason, 'timeout');
  assert.equal(r.final.winner, 'blue');
  assert.equal(r.final.rev, 1);
  assert.equal(r.log.renders.red[1], 1, 'the forfeit snapshot was rendered after a resync');
});

test('an index outside the list forfeits with reason invalid-move', async () => {
  const red = seat({ onChoose: () => 24 });
  const r = await runMatch({ ...base, seats: { red, blue: seat() } });
  assert.equal(r.final.reason, 'invalid-move');
  assert.equal(r.final.winner, 'blue');
});

test('a host failure is a system error, not a forfeit', async () => {
  const red = seat({ onChoose: () => { throw new Error('postMessage could not clone'); } });
  const r = await runMatch({ ...base, seats: { red, blue: seat() } });
  assert.equal(r.final.status, 'playing');
  assert.match(r.error, /system error/);
  assert.notEqual(everyRevisionRendered(r), null);
});

test('stop is honoured between moves', async () => {
  let moves = 0;
  const r = await runMatch({
    ...base,
    seats: { red: seat({ onChoose: () => { moves++; return 0; } }), blue: seat() },
    shouldStop: () => moves >= 2,
  });
  assert.equal(r.stopped, true);
  assert.equal(r.final.status, 'playing');
});

test('a throwing onEvent never becomes a seat problem', async (t) => {
  t.mock.method(console, 'warn', () => {}); // the runner reports it there
  const r = await runMatch({
    ...base,
    seats: { red: seat(), blue: seat() },
    onEvent: () => { throw new Error('paint failed'); },
  });
  assert.deepEqual(r.log.boardProblems, []);
  assert.equal(everyRevisionRendered(r, base.progressSteps), null);
});

