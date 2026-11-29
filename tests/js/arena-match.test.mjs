// The strength tool's arithmetic, arguments and openings
// (tools/arena-match.mjs): the same score-to-Elo as `jungle match`, an
// interval from the variance between colour-swapped pairs, flags that fail
// loudly, and openings that are reproducible and never end the game.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseArgs, randomOpening, scoreToElo, summarize } from '../../tools/arena-match.mjs';
import { applyMove, openingSnapshot } from '../../public/conformance/lib/referee.mjs';

test('score to Elo matches the CLI\'s', () => {
  assert.equal(scoreToElo(0.5), 0);
  assert.equal(scoreToElo(0), -800);
  assert.equal(scoreToElo(1), 800);
  assert.ok(Math.abs(scoreToElo(0.75) - 190.85) < 0.01);
});

test('per-game interval: even score, symmetric interval', () => {
  const s = summarize({ wins: 30, draws: 140, losses: 30 });
  assert.equal(s.games, 200);
  assert.equal(s.score, 0.5);
  assert.equal(s.elo, 0);
  assert.ok(Math.abs(s.lo + s.hi) < 1e-9 && s.lo < 0);
});

test('pair interval: engines that split every pair have no spread at all', () => {
  const s = summarize({ wins: 30, draws: 140, losses: 30, pairScores: new Array(100).fill(0.5) });
  assert.deepEqual([s.score, s.elo, s.lo, s.hi], [0.5, 0, 0, 0]);
  // Pairs that disagree widen it again.
  const mixed = summarize({ wins: 2, draws: 0, losses: 2, pairScores: [1, 0] });
  assert.ok(mixed.lo < 0 && mixed.hi > 0);
});

test('flags fail loudly', () => {
  const base = ['--a', 'x.wasm', '--b', 'y.wasm'];
  assert.equal(parseArgs([...base, '--pairs', '3']).pairs, 3);
  assert.throws(() => parseArgs([...base, '--pairs', 'abc']), /whole number/);
  assert.throws(() => parseArgs([...base, '--pair', '3']), /unknown flag --pair/);
  assert.throws(() => parseArgs([...base, '--pairs', '0']), /at least 1/);
  assert.throws(() => parseArgs([...base, '--difficulty', 'brutal']), /bad --difficulty/);
  assert.throws(() => parseArgs(['--a', 'x.wasm']), /usage/);
  assert.throws(() => parseArgs([...base, 'stray']), /unexpected/);
});

test('openings are reproducible, legal and still playing', () => {
  for (let seed = 0; seed < 50; seed++) {
    const a = randomOpening(seed, 6);
    assert.deepEqual(a, randomOpening(seed, 6));
    let s = openingSnapshot('red');
    for (const m of a) s = applyMove(s, m);
    assert.equal(s.status, 'playing');
    assert.equal(a.length, 6);
  }
  assert.notDeepEqual(randomOpening(1, 6), randomOpening(2, 6));
});
