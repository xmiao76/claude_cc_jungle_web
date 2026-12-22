#!/usr/bin/env node
// Render the release entrant's own frames to PNG, for the UI review: the
// frames the Arena shows, drawn by the component itself through jco with only
// `display.present` supplied.
//
//   node tools/arena-frames.mjs [entrant.wasm] [out-dir]
//
// Defaults: the entrant release/manifest.json names, into docs/screenshots/.
// Writes the opening (unflipped and flipped), a mid-game position with its last
// move half-animated and settled, the terminal banners of a den win and a
// repetition draw, and a lion's leap over the river that ends in a capture.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';

import { nodeToolkit } from './lib/node-toolkit.mjs';
import { frameRecorder, instantiateEntrant, transpileEntrant } from '../public/conformance/lib/entrant.mjs';
import { applyMove, legalMoves, openingSnapshot } from '../public/conformance/lib/referee.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const releaseEntrant = () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'release', 'manifest.json'), 'utf8'));
  return join(ROOT, 'release', manifest.file);
};
const file = process.argv[2] ?? releaseEntrant();
const out = process.argv[3] ?? join(ROOT, 'docs', 'screenshots');

function sparse(board) {
  const s = openingSnapshot('red');
  s.board = new Array(63).fill(undefined);
  for (const [sq, label] of Object.entries(board)) {
    const [owner, kind] = label.split(':');
    s.board[Number(sq)] = { owner, kind };
  }
  return s;
}

function play(s, moves) {
  for (const [src, dst] of moves) s = applyMove(s, { src, dst });
  return s;
}

const toolkit = await nodeToolkit();
const entrant = await transpileEntrant(readFileSync(file), toolkit);
const rec = frameRecorder();
const game = await instantiateEntrant(entrant, rec.present);

let mid = openingSnapshot('red');
for (let i = 0; i < 14; i++) { const l = legalMoves(mid); mid = applyMove(mid, l[(i * 7 + 3) % l.length]); }
const den = play(sparse({ 2: 'red:cat', 0: 'blue:rat', 45: 'red:lion' }), [[2, 3]]);
// A real game, since the entrant finds the captured animal by replaying it: the
// lion goes over the river from F7 to F3 and takes the wolf.
const leap = play(openingSnapshot('red'),
  [[42, 43], [14, 7], [54, 61], [18, 19], [62, 55], [6, 5], [55, 54], [5, 4], [54, 47], [0, 1], [47, 19]]);
const repeated = play(sparse({ 42: 'red:cat', 6: 'blue:dog', 30: 'red:rat', 16: 'blue:leopard' }),
  [[42, 43], [6, 5], [43, 42], [5, 6], [42, 43], [6, 5], [43, 42], [5, 6]]);
if (repeated.reason !== 'repetition') throw new Error(`expected a repetition draw, got ${repeated.reason}`);

const frames = [
  ['arena-01-opening', openingSnapshot('red'), false, 1000],
  ['arena-02-opening-flipped', openingSnapshot('red'), true, 1000],
  ['arena-03-midgame-moving', mid, false, 500],
  ['arena-04-midgame', mid, false, 1000],
  ['arena-05-midgame-flipped', mid, true, 1000],
  ['arena-06-den-win', den, false, 1000],
  ['arena-07-repetition-draw', repeated, true, 1000],
  ['arena-08-leap', leap, false, 450],
  ['arena-09-capture', leap, false, 800],
];
mkdirSync(out, { recursive: true });
for (const [name, snap, flipped, progress] of frames) {
  game.render(snap, flipped, progress);
  const f = rec.frames.at(-1);
  const png = new PNG({ width: f.width, height: f.height });
  png.data = Buffer.from(f.rgba);
  writeFileSync(join(out, `${name}.png`), PNG.sync.write(png));
  console.log(`${name}.png  ${f.width}x${f.height}`);
}
