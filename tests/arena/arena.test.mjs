// The release entrant, tested as the Arena will use it.
//
// Everything here loads the *exact release file* (public/arena/, as written by
// `npm run build:arena`) through jco-transpile 0.24.0 -- the Arena's own
// transpiler -- and supplies nothing but `display.present`. Covered:
//
//   * every item of the Arena admission checklist;
//   * the match behaviours the Arena relies on: deterministic choices, isolated
//     instances, flip changes only the view, complete games (as Red and as
//     Blue against the fixture, and against itself) with every revision
//     rendered on both boards;
//   * snapshot coverage: a jump, a capture, won / drawn / forfeited
//     snapshots, a direct replay seek;
//   * cross-build parity: the binary's choices equal the native policy's
//     (`jungle choose`), and the Rust adjudicator equals the JS referee
//     (`jungle walk`), repetition draws included;
//   * the identity rules: info().title and the release filename both follow
//     from the identity fields by the brief's rules (tools/lib/identity.mjs);
//   * the node-budget speed requirements.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { referenceContracts } from '../../tools/lib/contracts.mjs';
import { composeTitle, releaseFileName } from '../../tools/lib/identity.mjs';
import { nodeToolkit } from '../../tools/lib/node-toolkit.mjs';
import { inProcessSeat } from '../../public/conformance/lib/seat-inprocess.mjs';
import {
  admit, CONTRACT_CURRENT, CONTRACT_LEGACY, dummyComponent,
} from '../../public/conformance/lib/admission.mjs';
import {
  FRAME_BYTES, frameRecorder, instantiateEntrant, transpileEntrant,
} from '../../public/conformance/lib/entrant.mjs';
import {
  ANIMALS, applyMove, BOARD_REASONS, forfeit, legalMoves, openingSnapshot, replayTo,
} from '../../public/conformance/lib/referee.mjs';
import { everyRevisionRendered, runMatch } from '../../public/conformance/lib/match.mjs';

const ROOT = new URL('../../', import.meta.url);
const path = (p) => fileURLToPath(new URL(p, ROOT));
const manifest = JSON.parse(readFileSync(path('public/arena/manifest.json'), 'utf8'));
const RELEASE = readFileSync(path(`public/arena/${manifest.file}`));
const FIXTURE = readFileSync(path('public/conformance/fixture/jungle-fixture-1.0.0.wasm'));
const CLI = path(`rust/target/release/jungle${process.platform === 'win32' ? '.exe' : ''}`);

let toolkit;
let release;
let fixture;
let references;

before(async () => {
  toolkit = await nodeToolkit();
  release = await transpileEntrant(RELEASE, toolkit);
  fixture = await transpileEntrant(FIXTURE, toolkit);
  references = await referenceContracts(toolkit, path('.'));
});

/** A deterministic mid-game snapshot: play `n` plies by a fixed rule. */
function midgame(n, firstSide = 'red', pick = (legal, i) => legal[(i * 7 + 3) % legal.length]) {
  let s = openingSnapshot(firstSide);
  for (let i = 0; i < n && s.status === 'playing'; i++) s = applyMove(s, pick(legalMoves(s), i));
  return s;
}

function sparse(board, { toPlay = 'red', quiet = 0 } = {}) {
  const s = openingSnapshot('red');
  s.board = new Array(63).fill(undefined);
  for (const [sq, label] of Object.entries(board)) {
    const [owner, kind] = label.split(':');
    s.board[Number(sq)] = { owner, kind };
  }
  s.toPlay = toPlay;
  s.noCapturePlies = quiet;
  return s;
}

async function fresh(seed = 20261120, difficulty = 'medium', seat = 'red', entrant = release) {
  const rec = frameRecorder();
  const game = await instantiateEntrant(entrant, rec.present);
  game.init({ seat, difficulty, seed });
  return { game, rec };
}

// -- admission -----------------------------------------------------------

test('admission checklist passes on the release file', async () => {
  const report = await admit(RELEASE, toolkit, { references });
  assert.equal(report.failed, null, JSON.stringify(report.failed));
  assert.equal(report.ok, true);
  assert.equal(report.contract, CONTRACT_CURRENT, 'built against wit/jungle.wit, not the legacy record');
  assert.deepEqual(report.checks.map((c) => c.n), [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(report.sha256, manifest.sha256, 'manifest SHA-256 is stale');
  assert.match(report.wit, /import jungle:arena\/display@1\.0\.0;/);
  assert.match(report.wit, /export jungle:arena\/game@1\.0\.0;/);
  assert.equal((report.wit.match(/^\s*(import|export) /gm) ?? []).length, 2, report.wit);
  assert.equal(RELEASE.length, manifest.size);
  assert.ok(RELEASE.length < 4 * 1024 * 1024, `entrant is ${RELEASE.length} bytes`);
});

test('a core module and a foreign world are rejected', async () => {
  const core = new Uint8Array(RELEASE);
  core.set([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00], 0);
  assert.equal((await admit(core, toolkit, { references })).failed.n, 2);
  const other = await toolkit.componentNew(await toolkit.componentEmbed({
    dummy: true,
    witSource: 'package x:y@1.0.0; world w { export f: func() -> u32; }',
    world: 'w',
  }));
  assert.equal((await admit(other, toolkit, { references })).failed.n, 4);
});

test('the 9-field metadata contract of older binaries still passes check 4', async () => {
  // Dummy components have exactly a WIT's contract and trap on every call, so
  // each gets through #4 and #5 and then fails at #6 on its info() call.
  const legacy = await dummyComponent(toolkit, readFileSync(path('wit/legacy/jungle-9-field.wit'), 'utf8'));
  const old = await admit(legacy, toolkit, { references });
  assert.equal(old.contract, CONTRACT_LEGACY);
  assert.equal(old.failed.n, 6, JSON.stringify(old.failed));
  const current = await dummyComponent(toolkit, readFileSync(path('wit/jungle.wit'), 'utf8'));
  const now = await admit(current, toolkit, { references });
  assert.equal(now.contract, CONTRACT_CURRENT);
  assert.equal(now.failed.n, 6, JSON.stringify(now.failed));
  // Without the legacy reference, the 9-field record is a different contract.
  assert.equal((await admit(legacy, toolkit, { references: references.slice(0, 1) })).failed.n, 4);
});

test('info() matches the manifest and the site', async () => {
  const { game } = await fresh();
  const info = game.info();
  assert.deepEqual(info, manifest.metadata);
  // The identity agreed for this program, and the names the brief builds from it.
  assert.equal(info.model, 'Claude-Opus-5.6');
  assert.equal(info.codeAgent, 'ClaudeCode');
  assert.equal(info.modelPlatform, 'official');
  assert.equal(info.title, 'Claude-Opus-5.6 · ClaudeCode');
  assert.equal(info.title, composeTitle(info));
  assert.equal(manifest.file, releaseFileName(info));
  assert.equal(manifest.file, `claude-opus-5-6-claudecode-${info.gameVersion}.wasm`);
  assert.equal(info.gameVersion, JSON.parse(readFileSync(path('package.json'), 'utf8')).version);
  assert.equal(info.rulesId, 'desktop-jungle-v2');
  assert.equal(info.rulesDigest, 'a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57');
  // github-url: the public repository, as rust/Cargo.toml and package.json state it.
  assert.equal(info.githubUrl, 'https://github.com/xmiao76/claude_cc_jungle_web');
  assert.equal(info.githubUrl, JSON.parse(readFileSync(path('package.json'), 'utf8')).repository.url);
  // info() needs no init, and render works before init too.
  const rec = frameRecorder();
  const bare = await instantiateEntrant(release, rec.present);
  assert.deepEqual(bare.info(), info);
  bare.render(openingSnapshot('red'), false, 1000);
  assert.equal(rec.frames.length, 1);
});

// -- match behaviour -----------------------------------------------------

test('deterministic choices: fresh instance, second instance, renders in between', async () => {
  const cases = [openingSnapshot('red'), openingSnapshot('blue'), midgame(9), midgame(24, 'blue'), midgame(41)];
  for (const s of cases) {
    const legal = legalMoves(s);
    for (const budget of [1_000, 20_000]) {
      const a = await fresh();
      const want = a.game.chooseMove(s, legal, budget);
      const b = await fresh();
      for (const p of [200, 400, 600, 800, 1000]) b.game.render(s, p === 400, p);
      b.game.render(midgame(3), true, 1000);
      assert.equal(b.game.chooseMove(s, legal, budget), want, `rev ${s.rev} budget ${budget}`);
      assert.equal(a.game.chooseMove(s, legal, budget), want, 'same instance, asked again');
    }
  }
});

test('instances are isolated', async () => {
  const s = midgame(12);
  const legal = legalMoves(s);
  const answers = {};
  for (const seed of [1, 2, 3, 4]) answers[seed] = (await fresh(seed, 'easy')).game.chooseMove(s, legal, 3_000);
  const pair = [await fresh(1, 'easy'), await fresh(2, 'easy')];
  const more = [await fresh(3, 'easy'), await fresh(4, 'easy')];
  // Interleave calls across four live instances of one file.
  for (let round = 0; round < 2; round++) {
    assert.equal(pair[0].game.chooseMove(s, legal, 3_000), answers[1]);
    assert.equal(more[1].game.chooseMove(s, legal, 3_000), answers[4]);
    assert.equal(pair[1].game.chooseMove(s, legal, 3_000), answers[2]);
    assert.equal(more[0].game.chooseMove(s, legal, 3_000), answers[3]);
  }
});

test('flip changes only the view', async () => {
  const s = midgame(15);
  const { game, rec } = await fresh();
  game.render(s, false, 1000);
  game.render(s, false, 1000);
  game.render(s, true, 1000);
  const [a, b, f] = rec.frames;
  assert.deepEqual(a.rgba, b.rgba, 'same snapshot unflipped twice must be identical');
  assert.notDeepEqual(a.rgba, f.rgba, 'flipped frame must differ');
  for (const fr of rec.frames) {
    assert.equal(fr.rgba.length, FRAME_BYTES);
    assert.equal(fr.width, 448);
    assert.equal(fr.height, 576);
    for (let i = 3; i < fr.rgba.length; i += 4) if (fr.rgba[i] !== 255) assert.fail('non-opaque pixel');
  }
  // Rendering touched nothing the strategy sees.
  const legal = legalMoves(s);
  assert.equal(game.chooseMove(s, legal, 5_000), (await fresh()).game.chooseMove(s, legal, 5_000));
});

test('jump, capture, terminal, forfeit and seek snapshots all render one valid frame', async () => {
  const jump = applyMove(sparse({ 15: 'red:lion', 0: 'blue:rat' }), { src: 15, dst: 43 });
  const capture = applyMove(sparse({ 42: 'red:wolf', 43: 'blue:cat', 6: 'blue:dog' }), { src: 42, dst: 43 });
  const den = applyMove(sparse({ 2: 'red:cat', 0: 'blue:rat' }), { src: 2, dst: 3 });
  const drawn = applyMove(sparse({ 42: 'red:cat', 6: 'blue:dog' }, { quiet: 99 }), { src: 42, dst: 43 });
  let repeated = sparse({ 42: 'red:cat', 6: 'blue:dog' });
  for (const [src, dst] of [[42, 43], [6, 5], [43, 42], [5, 6], [42, 43], [6, 5], [43, 42], [5, 6]]) {
    repeated = applyMove(repeated, { src, dst });
  }
  const immobile = applyMove(sparse({ 2: 'red:dog', 7: 'red:cat', 0: 'blue:rat' }, { quiet: 99 }), { src: 2, dst: 1 });
  const game40 = midgame(40);
  const forfeited = forfeit(game40, game40.toPlay, 'timeout');
  const seek = replayTo('red', game40.history, 17); // straight to rev 17
  assert.equal(den.status, 'won');
  assert.equal(drawn.status, 'drawn');
  assert.equal(immobile.reason, 'immobilization');
  assert.equal(repeated.reason, 'repetition');
  const { game, rec } = await fresh();
  for (const s of [jump, capture, den, drawn, repeated, immobile, forfeited, seek, game40]) {
    for (const progress of [0, 333, 667, 1000]) {
      for (const flipped of [false, true]) {
        const before = rec.frames.length;
        game.render(s, flipped, progress);
        assert.equal(rec.frames.length - before, 1, `rev ${s.rev} ${s.status} p${progress}`);
        assert.equal(rec.frames.at(-1).rgba.length, FRAME_BYTES);
      }
    }
  }
  // A capture mid-animation differs from its settled frame; a forfeit has no
  // move to animate, so it is the same at any progress.
  const real = midgame(6);
  game.render(real, false, 500);
  game.render(real, false, 1000);
  assert.notDeepEqual(rec.frames.at(-2).rgba, rec.frames.at(-1).rgba);
  game.render(forfeited, false, 200);
  game.render(forfeited, false, 1000);
  assert.deepEqual(rec.frames.at(-2).rgba, rec.frames.at(-1).rgba);
});

// -- complete games --------------------------------------------------------

async function match(red, blue, extra = {}) {
  const result = await runMatch({
    seats: { red: await inProcessSeat(red), blue: await inProcessSeat(blue) },
    difficulty: 'medium',
    seed: 20261120,
    budget: 20_000,
    moveDeadlineMs: 5_000,
    ...extra,
  });
  const f = result.final;
  assert.notEqual(f.status, 'forfeited', `forfeit: ${result.log.forfeitDetail ?? f.reason}`);
  assert.ok(['won', 'drawn'].includes(f.status), f.status);
  assert.ok(BOARD_REASONS.includes(f.reason), f.reason);
  assert.equal(everyRevisionRendered(result), null);
  assert.deepEqual(result.log.boardProblems, []);
  // Both boards saw the same official result.
  assert.equal(result.log.snapshots.at(-1), f);
  return result;
}

test('complete game: release as Red against the fixture', async () => {
  const r = await match(release, fixture);
  assert.equal(r.final.winner, 'red', `${r.final.status} ${r.final.reason}`);
});

test('complete game: release as Blue against the fixture', async () => {
  const r = await match(fixture, release);
  assert.equal(r.final.winner, 'blue', `${r.final.status} ${r.final.reason}`);
});

test('complete game: release against itself', async () => {
  const r = await match(release, release);
  const slowest = Math.max(...r.log.moveTimes.red, ...r.log.moveTimes.blue);
  assert.ok(slowest < 1_000, `a 20k-node move took ${Math.round(slowest)} ms`);
});

test('Blue first is honoured end to end', async () => {
  const r = await match(release, fixture, { firstSide: 'blue', seed: 5 });
  assert.equal(r.final.history.length > 0, true);
  assert.equal(r.log.snapshots[0].toPlay, 'blue');
});

// -- speed -----------------------------------------------------------------

test('node budgets fit the Arena deadlines', async () => {
  const { game } = await fresh(7, 'hard');
  for (const s of [openingSnapshot('red'), midgame(30)]) {
    const legal = legalMoves(s);
    let t = performance.now();
    game.chooseMove(s, legal, 20_000);
    const at20k = performance.now() - t;
    t = performance.now();
    game.chooseMove(s, legal, 500_000);
    const at500k = performance.now() - t;
    assert.ok(at20k < 1_000, `20k nodes took ${Math.round(at20k)} ms`);
    assert.ok(at500k < 5_000, `500k nodes took ${Math.round(at500k)} ms`);
  }
});

// -- cross-build parity ------------------------------------------------------

function cli(args, input) {
  assert.ok(existsSync(CLI), `build the native CLI first: ${CLI}`);
  const r = spawnSync(CLI, args, { input, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

test('the binary chooses exactly what the native policy chooses', async () => {
  const queries = [];
  const positions = [openingSnapshot('red'), openingSnapshot('blue'), midgame(7), midgame(18, 'blue'), midgame(33), midgame(52)];
  for (const s of positions) {
    if (s.status !== 'playing') continue;
    for (const [difficulty, budget, seed] of [['easy', 1_000, 1], ['medium', 20_000, 20261120], ['hard', 5_000, 99], ['hard', 50_000, 3]]) {
      queries.push({ snapshot: s, legal: legalMoves(s), budget, difficulty, seed });
    }
  }
  const native = cli(['choose'], queries.map((q) => JSON.stringify(q)).join('\n'));
  assert.equal(native.length, queries.length);
  for (const [i, q] of queries.entries()) {
    const { game } = await fresh(q.seed, q.difficulty);
    const got = game.chooseMove(q.snapshot, q.legal, q.budget);
    assert.equal(got, native[i].index, `query ${i}: rev ${q.snapshot.rev} ${q.difficulty} ${q.budget}`);
  }
});

function sameWalks(games) {
  const reasons = new Set();
  for (const g of games) {
    let s = openingSnapshot(g.firstSide);
    for (const p of g.plies) {
      assert.equal(legalMoves(s).length, p.legal, `legal count at rev ${s.rev}`);
      s = applyMove(s, { src: p.move[0], dst: p.move[1] });
      const board = s.board.map((c) => (!c ? '.' : c.owner === 'red'
        ? String(ANIMALS.indexOf(c.kind) + 1) : String.fromCharCode(97 + ANIMALS.indexOf(c.kind)))).join('');
      assert.equal(board, p.board, `board at rev ${s.rev}`);
      assert.equal(s.noCapturePlies, p.noCapturePlies);
      assert.equal(s.toPlay, p.toPlay);
      assert.equal(s.status, p.status);
      assert.equal(s.winner ?? null, p.winner);
      assert.equal(s.reason, p.reason);
    }
    assert.notEqual(s.status, 'playing');
    reasons.add(s.reason);
  }
  return reasons;
}

test('the Rust adjudicator and the JS referee agree ply by ply', () => {
  const games = cli(['walk', '40', '20261120']);
  assert.equal(games.length, 40);
  const reasons = sameWalks(games);
  assert.ok(reasons.size >= 2, `walks only ended by ${[...reasons]}`);
});

test('they agree on repetition draws too', () => {
  // Each side steps straight back a fifth of the time, so many games end in
  // the threefold repetition draw -- and the rest in the other results.
  const games = cli(['walk', '40', '20261128', '--repeat-bias', '20']);
  assert.equal(games.length, 40);
  const reasons = sameWalks(games);
  assert.ok(reasons.has('repetition'), `no repetition draw among ${[...reasons]}`);
  assert.ok(reasons.size >= 2, `walks only ended by ${[...reasons]}`);
});
