#!/usr/bin/env node
// Head-to-head strength between two Arena entrants, component against
// component, refereed by the JavaScript referee (desktop-jungle-v2 rules).
//
//   node tools/arena-match.mjs --a release/<new>.wasm --b reports/prev/<old>.wasm \
//        [--pairs 100] [--nodes 20000] [--difficulty hard] [--plies 6] [--seed 1] \
//        [--threads 8] [--json reports/strength.json]
//
// This is the brief's strength report -- "the release against the previous
// version ... two games per pairing with the colours swapped" -- run on the
// exact binaries, not on the engine's parameters (that is `jungle match`).
// Each pair opens with the same seeded random plies, played by the runner as
// ordinary recorded revisions; A takes Red in one game and Blue in the other.
// The node budget is each move's ceiling, as in the Arena; no frames are drawn.
// Score and Elo are A's, with a 95% interval from the per-game variance (the
// same formula as `jungle match`).
//
// Entrants of either contract load here (a 9-field metadata record is fine):
// nothing is admitted, so an older release under another rules profile still
// plays -- under these rules, which is the point of the comparison.

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, basename } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';

import { isMain } from './lib/is-main.mjs';
import { nodeToolkit } from './lib/node-toolkit.mjs';
import { transpileEntrant } from '../public/conformance/lib/entrant.mjs';
import { runMatch } from '../public/conformance/lib/match.mjs';
import { applyMove, legalMoves, openingSnapshot } from '../public/conformance/lib/referee.mjs';
import { inProcessSeat } from '../public/conformance/lib/seat-inprocess.mjs';

/** SplitMix32-ish, deterministic, no dependency. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return ((z ^ (z >>> 16)) >>> 0) / 2 ** 32;
  };
}

/** `plies` random legal plies from the opening, stopping before any result. */
export function randomOpening(seed, plies) {
  const next = rng(seed);
  let s = openingSnapshot('red');
  const moves = [];
  for (let i = 0; i < plies; i++) {
    const legal = legalMoves(s);
    const m = legal[Math.floor(next() * legal.length)];
    const after = applyMove(s, m);
    if (after.status !== 'playing') break;
    s = after;
    moves.push({ src: m.src, dst: m.dst });
  }
  return moves;
}

export function scoreToElo(score) {
  if (score <= 0) return -800;
  if (score >= 1) return 800;
  return 400 * Math.log10(score / (1 - score));
}

/**
 * A's score and Elo with a 95% interval. With `pairScores` (A's mean score in
 * each colour-swapped pair) the interval comes from the variance between
 * pairs: a pair's two games share an opening and are not independent.
 * Without them it falls back to the per-game variance of W/D/L, the formula
 * `jungle match` reports.
 */
export function summarize({ wins, draws, losses, pairScores }) {
  const n = wins + draws + losses;
  const s = n ? (wins + 0.5 * draws) / n : 0.5;
  const clamp = (x) => Math.min(1, Math.max(0, x));
  let stderr;
  if (pairScores?.length >= 2) {
    const m = pairScores.length;
    const mean = pairScores.reduce((a, x) => a + x, 0) / m;
    stderr = Math.sqrt(pairScores.reduce((a, x) => a + (x - mean) ** 2, 0) / m / m);
  } else if (n >= 2) {
    stderr = Math.sqrt((wins * (1 - s) ** 2 + draws * (0.5 - s) ** 2 + losses * s ** 2) / n / n);
  } else {
    return { games: n, score: s, elo: scoreToElo(s), lo: -800, hi: 800 };
  }
  return {
    games: n,
    score: s,
    elo: scoreToElo(s),
    lo: scoreToElo(clamp(s - 1.96 * stderr)),
    hi: scoreToElo(clamp(s + 1.96 * stderr)),
  };
}

const USAGE = 'usage: --a <entrant.wasm> --b <entrant.wasm> [--pairs N] [--nodes N] [--difficulty easy|medium|hard]'
  + ' [--plies N] [--seed N] [--threads N] [--json out.json]';
const TEXT_FLAGS = ['a', 'b', 'json', 'difficulty'];
const NUMBER_FLAGS = ['pairs', 'nodes', 'plies', 'seed', 'threads'];

export function parseArgs(argv) {
  const o = { pairs: 100, nodes: 20_000, difficulty: 'hard', plies: 6, seed: 1, threads: availableParallelism() };
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--')) throw new Error(`unexpected ${JSON.stringify(argv[i])}\n${USAGE}`);
    const [k, v] = [argv[i].slice(2), argv[i + 1]];
    if (v === undefined) throw new Error(`--${k} needs a value`);
    if (TEXT_FLAGS.includes(k)) {
      o[k] = v;
    } else if (NUMBER_FLAGS.includes(k)) {
      const x = Number(v);
      if (!Number.isInteger(x) || x < 0) throw new Error(`--${k} wants a whole number, got ${JSON.stringify(v)}`);
      o[k] = x;
    } else {
      throw new Error(`unknown flag --${k}\n${USAGE}`);
    }
  }
  if (!o.a || !o.b) throw new Error(USAGE);
  if (o.pairs < 1 || o.threads < 1) throw new Error('--pairs and --threads must be at least 1');
  if (!['easy', 'medium', 'hard'].includes(o.difficulty)) throw new Error(`bad --difficulty ${o.difficulty}`);
  return o;
}

/** One game: A's result ('win' | 'draw' | 'loss') and how it ended. */
async function playGame(entrants, { aIsRed, opening, o, seed }) {
  const [a, b] = entrants;
  const red = await inProcessSeat(aIsRed ? a : b);
  const blue = await inProcessSeat(aIsRed ? b : a);
  const r = await runMatch({
    seats: { red, blue },
    difficulty: o.difficulty,
    seed,
    budget: o.nodes,
    render: false,
    openingPlies: opening,
    // In-process seats cannot be pre-empted; these generous limits only catch
    // a runaway, they are not part of the comparison.
    moveDeadlineMs: 120_000,
    initDeadlineMs: 120_000,
  });
  if (r.error) throw new Error(r.error);
  const f = r.final;
  const aSide = aIsRed ? 'red' : 'blue';
  const result = !f.winner ? 'draw' : f.winner === aSide ? 'win' : 'loss';
  return { result, status: f.status, reason: f.reason, rev: f.rev };
}

async function worker() {
  const { a, b, pairs, o } = workerData;
  const toolkit = await nodeToolkit();
  const entrants = [await transpileEntrant(readFileSync(a), toolkit), await transpileEntrant(readFileSync(b), toolkit)];
  for (const i of pairs) {
    const opening = randomOpening(o.seed * 1_000_003 + i, o.plies);
    const seed = (o.seed + i) >>> 0;
    const games = [];
    for (const aIsRed of [true, false]) games.push(await playGame(entrants, { aIsRed, opening, o, seed }));
    parentPort.postMessage({ pair: i, games });
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const threads = Math.max(1, Math.min(o.threads, o.pairs));
  const buckets = Array.from({ length: threads }, () => []);
  for (let i = 0; i < o.pairs; i++) buckets[i % threads].push(i);
  const tally = { wins: 0, draws: 0, losses: 0, pairScores: [] };
  const reasons = {};
  const points = { win: 1, draw: 0.5, loss: 0 };
  const t0 = Date.now();
  let done = 0;
  await Promise.all(buckets.map((pairs) => new Promise((resolve, reject) => {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { a: o.a, b: o.b, pairs, o } });
    w.on('message', ({ games }) => {
      tally.pairScores.push(games.reduce((a, g) => a + points[g.result], 0) / games.length);
      for (const g of games) {
        tally[{ win: 'wins', draw: 'draws', loss: 'losses' }[g.result]]++;
        reasons[g.reason] = (reasons[g.reason] ?? 0) + 1;
      }
      done++;
      if (done % 10 === 0 || done === o.pairs) {
        const s = summarize(tally);
        process.stderr.write(`  ${done}/${o.pairs} pairs  +${tally.wins} =${tally.draws} -${tally.losses}`
          + `  ${(100 * s.score).toFixed(1)}%  ${s.elo.toFixed(0)} [${s.lo.toFixed(0)}, ${s.hi.toFixed(0)}]\n`);
      }
    });
    w.on('error', reject);
    w.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`worker exited ${code}`))));
  })));
  const s = summarize(tally);
  const report = {
    a: basename(o.a),
    b: basename(o.b),
    difficulty: o.difficulty,
    nodes: o.nodes,
    pairs: o.pairs,
    openingPlies: o.plies,
    seed: o.seed,
    wins: tally.wins,
    draws: tally.draws,
    losses: tally.losses,
    ...s,
    reasons,
    seconds: Math.round((Date.now() - t0) / 1000),
  };
  console.log(`${report.a} vs ${report.b}  ${o.difficulty} ${o.nodes.toLocaleString('en-US')} nodes, ${s.games} games`
    + ` (${o.pairs} colour-swapped pairs, ${o.plies} random opening plies)`);
  console.log(`  +${tally.wins} =${tally.draws} -${tally.losses}  score ${(100 * s.score).toFixed(1)}%`
    + `  Elo ${s.elo.toFixed(0)} [${s.lo.toFixed(0)}, ${s.hi.toFixed(0)}]  (${report.seconds} s)`);
  console.log(`  endings: ${Object.entries(reasons).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  if (o.json) {
    mkdirSync(dirname(o.json), { recursive: true });
    writeFileSync(o.json, `${JSON.stringify(report, null, 2)}\n`);
  }
}

if (!isMainThread) {
  worker().catch((e) => {
    console.error(e);
    process.exit(1);
  });
} else if (isMain(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message ?? e);
    process.exit(1);
  });
}
