#!/usr/bin/env node
// Derive the red piece set from the blue one.
//
//   node tools/recolor-pieces.mjs            # writes public/assets/pieces/*_red.png
//   node tools/recolor-pieces.mjs --check    # exit 1 if the committed files differ
//
// The pieces are flat-palette pixel art whose team colour is six shades of one
// blue (hue 218-220 degrees). Rotating only pixels in the blue hue band to red,
// keeping each pixel's saturation and lightness, recolours the team while the
// gold manes, pink ears, white tusks and outlines stay exactly as drawn. The
// output is committed (the site and the Arena component both embed it), and
// `--check` in CI proves it is still what this script produces.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pngjs from 'pngjs';

const { PNG } = pngjs;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PIECES = join(ROOT, 'public', 'assets', 'pieces');
const ANIMALS = ['rat', 'cat', 'dog', 'wolf', 'leopard', 'tiger', 'lion', 'elephant'];

const BLUE_BAND = [190, 250]; // degrees
const MIN_SATURATION = 0.3;
const RED_HUE = 2; // degrees

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
      : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

export function recolor(png) {
  const out = new PNG({ width: png.width, height: png.height });
  png.data.copy(out.data);
  for (let i = 0; i < out.data.length; i += 4) {
    if (out.data[i + 3] === 0) continue;
    const [h, s, l] = rgbToHsl(out.data[i], out.data[i + 1], out.data[i + 2]);
    if (h < BLUE_BAND[0] || h > BLUE_BAND[1] || s < MIN_SATURATION) continue;
    const [r, g, b] = hslToRgb(RED_HUE, s, l);
    out.data[i] = r;
    out.data[i + 1] = g;
    out.data[i + 2] = b;
  }
  return PNG.sync.write(out, { colorType: 6 });
}

const check = process.argv.includes('--check');
let stale = 0;
for (const animal of ANIMALS) {
  const src = PNG.sync.read(readFileSync(join(PIECES, `${animal}_blue.png`)));
  const bytes = recolor(src);
  const dest = join(PIECES, `${animal}_red.png`);
  if (check) {
    let current;
    try { current = readFileSync(dest); } catch { current = null; }
    if (!current || !current.equals(bytes)) {
      console.error(`stale: ${dest}`);
      stale++;
    }
  } else {
    writeFileSync(dest, bytes);
    console.log(`wrote ${dest} (${bytes.length} bytes)`);
  }
}
if (stale) process.exit(1);
