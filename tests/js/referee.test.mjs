// The conformance host's JavaScript referee against every independent source
// of truth in the repository: the brief's cases (shared fixture file), the
// 10,000-position golden corpus both engines reproduce, and forfeits.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import {
  ANIMALS, applyMove, forfeit, legalMoves, legalMovesFor, openingSnapshot,
  positionStatus, replayTo, RefereeError, terrain,
} from '../../public/conformance/lib/referee.mjs';

const root = new URL('../../', import.meta.url);
const fixtures = JSON.parse(
  readFileSync(new URL('tests/fixtures/desktop-jungle-v1-cases.json', root), 'utf8'),
);

function sparse(board, quiet = 0) {
  const s = openingSnapshot('red');
  s.board = new Array(63).fill(undefined);
  for (const [sq, label] of Object.entries(board)) {
    const [owner, kind] = label.split(':');
    s.board[Number(sq)] = { owner, kind };
  }
  s.noCapturePlies = quiet;
  return s;
}

const has = (moves, [src, dst]) => moves.some((m) => m.src === src && m.dst === dst);

test('the brief\'s 23 legality cases', () => {
  const cases = fixtures.legality.cases;
  assert.equal(cases.length, 23);
  for (const [name, board, move, expected] of cases) {
    assert.equal(has(legalMoves(sparse(board)), move), expected, name);
  }
});

test('the brief\'s adjudication table', () => {
  for (const c of fixtures.adjudication.cases) {
    const s0 = sparse(c.board, c.quietBefore);
    const s1 = applyMove(s0, { src: c.move[0], dst: c.move[1] });
    assert.equal(s1.noCapturePlies, c.quietAfter, c.name);
    assert.equal(s1.history.length, 1, c.name);
    assert.equal(s1.rev, 1, c.name);
    assert.equal(s1.status, c.status, c.name);
    assert.equal(s1.winner ?? null, c.winner, c.name);
    assert.equal(s1.reason, c.reason, c.name);
    assert.equal(s1.toPlay, 'blue', `${c.name}: to-play passes even when terminal`);
  }
});

test('opening handshake', () => {
  const o = fixtures.opening;
  const red = openingSnapshot('red');
  for (const [side, squares] of Object.entries(o.layout)) {
    for (const [animal, sq] of Object.entries(squares)) {
      assert.deepEqual(red.board[sq], { owner: side, kind: animal });
    }
  }
  const legal = legalMoves(red);
  assert.equal(legal.length, o.legalCount);
  assert.deepEqual([legal[0].src, legal[0].dst], o.redFirst.index0);
  assert.deepEqual([legal[23].src, legal[23].dst], o.redFirst.index23);
  const blue = legalMoves(openingSnapshot('blue'));
  assert.equal(blue.length, o.legalCount);
  assert.deepEqual([blue[0].src, blue[0].dst], o.blueFirst.index0);

  const after = applyMove(red, legal[0]);
  const a = o.afterRedIndex0;
  assert.equal(after.rev, a.rev);
  for (const sq of a.empty) assert.equal(after.board[sq], undefined);
  for (const [sq, label] of Object.entries(a.occupied)) {
    const [owner, kind] = label.split(':');
    assert.deepEqual(after.board[Number(sq)], { owner, kind });
  }
  assert.equal(after.noCapturePlies, a.noCapturePlies);
  assert.deepEqual(after.history.map((m) => [m.src, m.dst]), a.history);
  assert.equal(after.toPlay, a.toPlay);
  assert.equal(after.status, a.status);
  // The input snapshot is untouched.
  assert.equal(red.rev, 0);
  assert.equal(red.history.length, 0);
});

test('terrain matches the rules profile', () => {
  const profile = JSON.parse(readFileSync(new URL('rules/desktop-jungle-v1.json', root), 'utf8'));
  for (let sq = 0; sq < 63; sq++) {
    const t = terrain(sq);
    if (profile.water.includes(sq)) assert.equal(t.kind, 'water');
    else if (sq === profile.den.red) assert.deepEqual(t, { kind: 'den', owner: 'red' });
    else if (sq === profile.den.blue) assert.deepEqual(t, { kind: 'den', owner: 'blue' });
    else if (profile.traps.red.includes(sq)) assert.deepEqual(t, { kind: 'trap', owner: 'red' });
    else if (profile.traps.blue.includes(sq)) assert.deepEqual(t, { kind: 'trap', owner: 'blue' });
    else assert.equal(t.kind, 'land');
  }
  assert.deepEqual(profile.animalsLowToHigh, ANIMALS);
});

test('agrees with both engines on all 10,000 golden-corpus positions', () => {
  // Corpus vocabulary: uppercase = the engine's Blue = wire red (bottom);
  // lowercase = Black = wire blue. Moves are fc,fr,tc,tr,captured.
  const text = gunzipSync(readFileSync(new URL('tests/golden/positions.txt.gz', root))).toString('ascii');
  const lines = text.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.equal(lines.length, 10_000);
  let checked = 0;
  for (const line of lines) {
    const [board, stm, halfmove, terminal, winner, n, ...mv] = line.split(' ');
    const cells = [...board].map((ch) => {
      if (ch === '.') return undefined;
      const lower = ch.toLowerCase();
      return { owner: ch === lower ? 'blue' : 'red', kind: ANIMALS[lower.charCodeAt(0) - 97] };
    });
    const toPlay = stm === 'B' ? 'red' : 'blue';
    const expected = mv.map((m) => {
      const [fc, fr, tc, tr] = m.split(',').map(Number);
      return `${fr * 7 + fc}-${tr * 7 + tc}`;
    }).sort();
    const got = legalMovesFor(cells, toPlay).map((m) => `${m.src}-${m.dst}`).sort();
    assert.deepEqual(got, expected, `moves differ for ${line.slice(0, 70)}`);
    assert.equal(got.length, Number(n));

    const st = positionStatus(cells, toPlay, Number(halfmove));
    assert.equal(st.status !== 'playing', terminal === '1', `terminal differs: ${board}`);
    const w = winner === '-' ? undefined : winner === 'B' ? 'red' : 'blue';
    assert.equal(st.winner, w, `winner differs: ${board}`);
    checked++;
  }
  assert.equal(checked, 10_000);
});

test('forfeits keep the board and advance the revision once', () => {
  const s1 = applyMove(openingSnapshot('red'), { src: 42, dst: 35 });
  for (const reason of ['timeout', 'trap', 'invalid-move']) {
    const f = forfeit(s1, 'blue', reason);
    assert.equal(f.rev, 2);
    assert.equal(f.status, 'forfeited');
    assert.equal(f.winner, 'red');
    assert.equal(f.reason, reason);
    assert.deepEqual(f.board, s1.board);
    assert.deepEqual(f.history, s1.history);
    assert.equal(f.toPlay, s1.toPlay);
    assert.equal(f.noCapturePlies, s1.noCapturePlies);
    assert.throws(() => applyMove(f, { src: 0, dst: 1 }), RefereeError);
  }
});

test('illegal moves and moves after the end are refused', () => {
  const s = openingSnapshot('red');
  assert.throws(() => applyMove(s, { src: 0, dst: 1 }), RefereeError, 'not red\'s piece');
  assert.throws(() => applyMove(s, { src: 42, dst: 44 }), RefereeError, 'not adjacent');
  const won = applyMove(sparse({ 2: 'red:cat', 0: 'blue:rat' }), { src: 2, dst: 3 });
  assert.equal(won.status, 'won');
  assert.deepEqual(legalMoves(won), []);
  assert.throws(() => applyMove(won, { src: 3, dst: 2 }), RefereeError);
});

test('replay reconstructs any revision', () => {
  let s = openingSnapshot('blue');
  for (let i = 0; i < 30 && s.status === 'playing'; i++) {
    const legal = legalMoves(s);
    s = applyMove(s, legal[(i * 11 + 5) % legal.length]);
  }
  const mid = replayTo('blue', s.history, 12);
  assert.equal(mid.rev, 12);
  assert.deepEqual(replayTo('blue', s.history, s.history.length).board, s.board);
});

