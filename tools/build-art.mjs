#!/usr/bin/env node
// Draw every picture in the game from the vector sources in tools/art/.
//
//   npm run build:art
//
// Writes, and the repository commits:
//   public/assets/         the site's art: WebP at two to three times board size
//   rust/crates/jungle-render/art/   the Arena entrant's art: PNG at the exact
//                                    size of its 448 x 576 frame, no resampling
//   both fonts' home       public/assets/fonts/JungleCut.ttf (drawn here too)
//
// The two outputs come from the same shapes, which is what keeps the Arena
// board and the site board the same game. Chromium (Playwright's) rasterises,
// so this is a tool to run when the art changes, not a step of every build.
// The build runs `--check` instead: art/SOURCES.sha256 beside the entrant's
// pictures records which sources they were drawn from.

import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { ANIMALS, RANKED } from './art/animals.mjs';
import { banner, BANNER } from './art/banner.mjs';
import { CELL, COLS, den, field, ROWS, trap } from './art/board.mjs';
import { buildFont } from './art/lettering.mjs';
import { curtain, glade } from './art/scene.mjs';
import { openRasteriser, svg } from './art/sheet.mjs';
import { token } from './art/tokens.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = join(ROOT, 'public', 'assets');
const ARENA = join(ROOT, 'rust', 'crates', 'jungle-render', 'art');
const SIDES = ['red', 'blue'];
const SQUARES = [['trap', trap], ['den', den]];

const SITE_CELL = 160; // the field, per square
const SPRITE = 256; // tokens, traps, dens
const HEAD = 224;
const ARENA_CELL = 64;
const WEBP = { type: 'image/webp', quality: 0.9 };

const box = (w, h, body, options) => svg(w, h, `0 0 ${w} ${h}`, body, options);
const cell = (body) => svg(CELL * 2, CELL * 2, `0 0 ${CELL} ${CELL}`, body);

async function site(r, write) {
  await write('board/field.webp', r.render(box(COLS * CELL, ROWS * CELL, field()), COLS * SITE_CELL, ROWS * SITE_CELL, WEBP));
  for (const side of SIDES) {
    for (const [name, draw] of SQUARES) {
      await write(`board/${name}_${side}.webp`, r.render(cell(draw(side)), SPRITE, SPRITE, WEBP));
    }
    for (const animal of RANKED) {
      await write(`pieces/${animal}_${side}.webp`, r.render(cell(token(animal, side)), SPRITE, SPRITE, WEBP));
    }
  }
  for (const animal of RANKED) {
    await write(`heads/${animal}.webp`, r.render(svg(HEAD * 2, HEAD * 2, '-4 -4 208 208', ANIMALS[animal]()), HEAD, HEAD, WEBP));
  }
  const far = { shadow: -3, blur: 5, opacity: 0.3 };
  const near = { shadow: 5, blur: 6, opacity: 0.5 };
  await write('scene/glade.webp', r.render(box(1600, 1000, glade(1600, 1000), far), 1600, 1000, { ...WEBP, quality: 0.8 }));
  await write('scene/leaves-left.webp', r.render(box(700, 1100, curtain(700, 1100, 5), near), 700, 1100, { ...WEBP, quality: 0.82 }));
  await write('scene/leaves-right.webp', r.render(
    box(700, 1100, `<g transform="translate(700 0) scale(-1 1)">${curtain(700, 1100, 23)}</g>`, near), 700, 1100, { ...WEBP, quality: 0.82 }));
  await write('icon.png', r.render(cell(token('tiger', 'red')), 64, 64));
}

async function arena(r, write) {
  await write('field.png', r.render(box(COLS * CELL, ROWS * CELL, field()), COLS * ARENA_CELL, ROWS * ARENA_CELL));
  for (const side of SIDES) {
    for (const [name, draw] of SQUARES) {
      await write(`${name}_${side}.png`, r.render(cell(draw(side)), ARENA_CELL, ARENA_CELL));
    }
    for (const animal of RANKED) {
      await write(`${animal}_${side}.png`, r.render(cell(token(animal, side)), ARENA_CELL, ARENA_CELL));
    }
  }
  for (const kind of [...SIDES, 'draw']) {
    await write(`banner_${kind}.png`, r.render(
      svg(BANNER.w * 3, BANNER.h * 3, `0 0 ${BANNER.w} ${BANNER.h}`, banner(kind), { shadow: 1.5, blur: 1.6, opacity: 0.45 }), BANNER.w, BANNER.h));
  }
}

/** A writer rooted at `dir` that reports what it wrote. */
function writerFor(dir, total) {
  return async (name, bytes) => {
    const data = await bytes;
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
    total.files += 1;
    total.bytes += data.length;
  };
}

/** One hash over the vector sources and this script, whatever the line endings. */
function sourcesDigest() {
  const sources = join(ROOT, 'tools', 'art');
  const paths = readdirSync(sources).sort().map((f) => join(sources, f));
  const hash = createHash('sha256');
  for (const path of [...paths, fileURLToPath(import.meta.url)]) {
    hash.update(readFileSync(path, 'utf8').replace(/\r\n/g, '\n'));
  }
  return `${hash.digest('hex')}\n`;
}

const STAMP = 'SOURCES.sha256';
if (process.argv.includes('--check')) {
  const drawnFrom = readFileSync(join(ARENA, STAMP), 'utf8').replace(/\r\n/g, '\n');
  const current = drawnFrom === sourcesDigest();
  console.log(current ? 'the art matches its sources' : 'the art is older than tools/art/: run `npm run build:art`');
  process.exit(current ? 0 : 1);
}

const total = { files: 0, bytes: 0 };
// The browser first: without one, the art already here must survive.
const rasteriser = await openRasteriser();
for (const old of ['board', 'pieces', 'heads', 'scene']) rmSync(join(SITE, old), { recursive: true, force: true });
rmSync(ARENA, { recursive: true, force: true });
try {
  await site(rasteriser, writerFor(SITE, total));
  await arena(rasteriser, writerFor(ARENA, total));
  await writerFor(ARENA, total)(STAMP, sourcesDigest());
} finally {
  await rasteriser.close();
}
await writerFor(SITE, total)('fonts/JungleCut.ttf', buildFont());
console.log(`${total.files} files, ${Math.round(total.bytes / 1024)} KB of art written`);
