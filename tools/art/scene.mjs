// The jungle around the game: a glade seen through layers of cut leaves, like
// a paper light box. The far sheets are light, the near ones dark.

import { banana, blade, flower, frond, monstera, place, random } from './foliage.mjs';

const TONES = [
  ['#2f8a52', '#7cc077'],
  ['#1f7049', '#4fa566'],
  ['#155840', '#2f8056'],
  ['#0e4335', '#22654a'],
  ['#09322a', '#174f3e'],
];

/** The glade: sun through mist, hills of forest, all behind the interface. */
export function glade(w, h) {
  const rng = random(77);
  const f = (v) => v.toFixed(1);
  let out = `<radialGradient id="sun" cx="0.36" cy="0.40" r="0.85"><stop offset="0" stop-color="#8fc46f"/><stop offset="0.20" stop-color="#4f9f62"/><stop offset="0.48" stop-color="#1f6f4e"/><stop offset="0.80" stop-color="#0f4a3a"/><stop offset="1" stop-color="#09322a"/></radialGradient><rect width="${w}" height="${h}" fill="url(#sun)"/>`;
  out += `<circle cx="${w * 0.36}" cy="${h * 0.36}" r="${h * 0.30}" fill="#cfe58e" opacity="0.16"/><circle cx="${w * 0.36}" cy="${h * 0.36}" r="${h * 0.215}" fill="#f4efaa" opacity="0.18"/>`;
  const ridges = [[0.60, '#3f9159', 0.55], [0.68, '#2c7c50', 0.75], [0.77, '#1c6446', 0.9], [0.87, '#114b39', 1]];
  for (const [level, colour, opacity] of ridges) {
    let d = `M0 ${h}`;
    let x = -40;
    let y = h * level + rng.range(-20, 20);
    d += `L-40 ${f(y)}`;
    while (x < w + 80) {
      const bump = rng.range(70, 150);
      const next = h * level + rng.range(-34, 34);
      d += `Q${f(x + bump / 2)} ${f(Math.min(y, next) - bump * 0.62)} ${f(x + bump)} ${f(next)}`;
      x += bump;
      y = next;
    }
    out += `<path class="cut" d="${d}L${w + 90} ${h + 20}L-40 ${h + 20}Z" fill="${colour}" opacity="${opacity}"/>`;
    for (let i = 0; i < 7; i++) {
      out += place(rng.range(0, w), h * level + rng.range(6, 40), rng.range(-24, 24), rng.range(0.9, 1.7), `<g opacity="${opacity}">${frond(colour, colour, 9)}</g>`);
    }
  }
  return out;
}

const KINDS = [
  (t, rng) => monstera(...TONES[t]) && [monstera(...TONES[t]), rng.range(1.5, 2.3)],
  (t, rng) => [frond(...TONES[t]), rng.range(2.4, 3.4)],
  (t, rng) => [banana(...TONES[t]), rng.range(2.1, 3.0)],
  (t, rng) => [blade(...TONES[t], 24), rng.range(1.8, 2.7)],
];

/** One side's curtain of leaves, growing in from x = 0. */
export function curtain(w, h, seed) {
  const rng = random(seed);
  let out = '';
  // From the back (light, reaching furthest) to the front (dark, at the edge).
  const layers = [[0, 0.50, 9], [1, 0.36, 10], [2, 0.22, 10], [3, 0.08, 10], [4, -0.05, 11]];
  for (const [tone, reach, count] of layers) {
    for (let i = 0; i < count; i++) {
      const v = (i + rng.range(0.2, 0.8)) / count;
      // The curtain opens in the middle and closes at the top and the bottom.
      const open = Math.sin(Math.PI * v) ** 0.8;
      const x = w * (reach * (1.12 - open * 0.75)) - 60;
      const y = v * h;
      const lean = 82 + (v - 0.5) * 95 + rng.range(-26, 26);
      const [body, scale] = KINDS[rng.int(0, KINDS.length - 1)](tone, rng);
      out += place(x, y, lean, scale * (0.82 + (1 - open) * 0.25), body);
    }
    if (tone === 1 || tone === 3) {
      for (let i = 0; i < 2; i++) {
        const v = rng.pick([rng.range(0.06, 0.2), rng.range(0.8, 0.94)]);
        const [petal, heart] = rng.pick([['#f0604a', '#ffcf6b'], ['#ffb347', '#d8372a'], ['#ffd9d2', '#f0604a']]);
        out += place(w * (reach * 0.8) + rng.range(30, 120), v * h, rng.range(0, 72), rng.range(1.8, 2.7), flower(petal, heart));
      }
    }
  }
  return out;
}
