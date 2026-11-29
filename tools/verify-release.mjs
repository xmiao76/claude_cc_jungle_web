#!/usr/bin/env node
// Verify the release file from the terminal, the way the Arena will use it.
//
//   npm run verify                      the entrant in release/ (its manifest)
//   npm run verify -- path/to/file.wasm any other entrant
//
//   1. The Arena's admission checklist, all 7 checks, in order. Our own
//      release must match the current contract, not just the legacy one.
//   2. Determinism: the same question in two fresh instances, and again after
//      renders, gets the same answer.
//   3. Three full matches refereed by the JavaScript referee -- as Red vs the
//      fixture, as Blue vs the fixture, and against itself -- at the brief's
//      settings (medium, seed 20261120, 20,000 nodes, 5 s per move), each
//      required to end in a referee result with every revision rendered on
//      both boards.
//
// Exit status 0 only if everything passes.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { referenceContracts } from './lib/contracts.mjs';
import { isMain } from './lib/is-main.mjs';
import { nodeToolkit } from './lib/node-toolkit.mjs';
import { admit, CONTRACT_CURRENT } from '../public/conformance/lib/admission.mjs';
import { transpileEntrant } from '../public/conformance/lib/entrant.mjs';
import { everyRevisionRendered, runMatch } from '../public/conformance/lib/match.mjs';
import {
  applyMove, BOARD_REASONS, legalMoves, openingSnapshot,
} from '../public/conformance/lib/referee.mjs';
import { inProcessSeat } from '../public/conformance/lib/seat-inprocess.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURE = join(ROOT, 'public', 'conformance', 'fixture', 'jungle-fixture-1.0.0.wasm');
const SETTINGS = { difficulty: 'medium', seed: 20261120, budget: 20_000, moveDeadlineMs: 5_000 };

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code, s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const ok = (s) => paint('32', s);
const bad = (s) => paint('31', s);
const dim = (s) => paint('2', s);

/** The release entrant, as release/manifest.json names it. */
export function defaultEntrant() {
  const dir = join(ROOT, 'release');
  const manifest = join(dir, 'manifest.json');
  if (!existsSync(manifest)) return null;
  const { file } = JSON.parse(readFileSync(manifest, 'utf8'));
  const wasm = readdirSync(dir).filter((f) => f.endsWith('.wasm'));
  if (!file || !wasm.includes(file) || wasm.length !== 1) return null;
  return join(dir, file);
}

export async function verify(file, { log = console.log, requireCurrent = false } = {}) {
  let failures = 0;
  const check = (pass, label, detail = '') => {
    log(`  ${pass ? ok('PASS') : bad('FAIL')}  ${label}${detail ? dim(`  ${detail}`) : ''}`);
    if (!pass) failures++;
    return pass;
  };

  const bytes = readFileSync(file);
  log(`\n${basename(file)}  ${dim(`${bytes.length.toLocaleString('en-US')} bytes`)}`);
  const toolkit = await nodeToolkit();

  // 1. Admission
  log('\nArena admission checklist');
  const references = await referenceContracts(toolkit, ROOT);
  const report = await admit(bytes, toolkit, { references });
  for (const c of report.checks) check(c.ok, `#${c.n} ${c.name}`, c.detail);
  if (!report.ok) {
    log(bad(`\nREJECTED at #${report.failed.n} ${report.failed.name}: ${report.failed.reason}`));
    return { ok: false, report };
  }
  if (requireCurrent) {
    check(report.contract === CONTRACT_CURRENT, 'built against wit/jungle.wit', report.contract);
  }
  const meta = report.metadata;
  log(dim(`  ${meta.title} ${meta.gameVersion} · model ${meta.model} · agent ${meta.codeAgent}`
    + ` · platform ${meta.modelPlatform || '(none)'}`));
  log(dim(`  sha256 ${report.sha256}`));

  // 2. Determinism
  log('\nMatch behaviour');
  const entrant = report.entrant;
  let s = openingSnapshot('red');
  for (let i = 0; i < 9; i++) { const l = legalMoves(s); s = applyMove(s, l[(i * 7 + 3) % l.length]); }
  const legal = legalMoves(s);
  const ask = async (renders) => {
    const seat = await inProcessSeat(entrant);
    await seat.init({ seat: s.toPlay, difficulty: SETTINGS.difficulty, seed: SETTINGS.seed });
    for (let p = 0; p < renders; p++) await seat.render(s, p % 2 === 1, 200 * (p + 1));
    return seat.chooseMove(s, legal, SETTINGS.budget);
  };
  const answers = [await ask(0), await ask(0), await ask(5)];
  check(answers.every((a) => a === answers[0]), 'same inputs, same move',
    `fresh, second instance, after renders: ${answers.join(', ')}`);
  const flip = await inProcessSeat(entrant);
  const f1 = await flip.render(s, false, 1000);
  const f2 = await flip.render(s, false, 1000);
  const f3 = await flip.render(s, true, 1000);
  check(Buffer.compare(f1.frame.rgba, f2.frame.rgba) === 0 && Buffer.compare(f1.frame.rgba, f3.frame.rgba) !== 0,
    'flip changes only the view', 'unflipped twice identical; flipped differs');

  // 3. Full matches
  log(`\nFull matches ${dim(`(${SETTINGS.difficulty}, seed ${SETTINGS.seed}, ${SETTINGS.budget.toLocaleString('en-US')} nodes, ${SETTINGS.moveDeadlineMs / 1000} s per move)`)}`);
  if (!existsSync(FIXTURE)) {
    check(false, 'fixture opponent', `missing ${FIXTURE} — run \`npm run release\``);
    return { ok: false, report };
  }
  const fixture = await transpileEntrant(readFileSync(FIXTURE), toolkit);
  const pairs = [
    ['as Red vs fixture', entrant, fixture, 'red'],
    ['as Blue vs fixture', fixture, entrant, 'blue'],
    ['against itself', entrant, entrant, null],
  ];
  for (const [label, red, blue, mustWin] of pairs) {
    const t0 = performance.now();
    const r = await runMatch({ seats: { red: await inProcessSeat(red), blue: await inProcessSeat(blue) }, ...SETTINGS });
    const f = r.final;
    const rendered = everyRevisionRendered(r);
    const slowest = Math.max(0, ...r.log.moveTimes.red, ...r.log.moveTimes.blue);
    const refereeResult = ['won', 'drawn'].includes(f.status) && BOARD_REASONS.includes(f.reason);
    const pass = !r.error && refereeResult && rendered === null && (!mustWin || f.winner === mustWin);
    check(pass, label,
      `${f.status}${f.winner ? ` ${f.winner}` : ''} by ${f.reason || r.error} at rev ${f.rev}, `
      + `slowest move ${Math.round(slowest)} ms, ${((performance.now() - t0) / 1000).toFixed(1)} s`
      + (rendered ? `, ${rendered}` : ''));
  }

  log(failures ? bad(`\n${failures} check(s) FAILED`) : ok('\nALL CHECKS PASSED — this file is ready to upload to the Arena'));
  return { ok: failures === 0, report };
}

if (isMain(import.meta.url)) {
  const file = process.argv[2] ?? defaultEntrant();
  if (!file) {
    console.error('No release file. Run `npm run release` first, or pass a .wasm path.');
    process.exit(2);
  }
  verify(file, { requireCurrent: !process.argv[2] }).then((r) => process.exit(r.ok ? 0 : 1)).catch((e) => {
    console.error(bad(String(e?.stack ?? e)));
    process.exit(1);
  });
}
