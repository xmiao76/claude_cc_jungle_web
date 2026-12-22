// The result banner the Arena entrant shows on its last frame: a paper sign in
// the winner's colour, framed by leaves. The renderer writes the words.

import { banana, blade, flower, frond, monstera, place } from './foliage.mjs';
import { SIDES } from './palette.mjs';

export const BANNER = { w: 448, h: 200 };

const TONE = {
  red: SIDES.red,
  blue: SIDES.blue,
  draw: { rim: '#d99a2b', deep: '#5d4413', light: '#ffcf6b' },
};

export function banner(kind) {
  const c = TONE[kind];
  const sign = 'M30 47 L418 40 L424 158 L24 162Z';
  const leaves = (s) => [
    [22, 52, -62, 0.62, frond('#1f7049', '#4fa566')], [36, 60, -24, 0.5, banana('#2f8a52', '#7cc077')],
    [18, 90, -98, 0.55, monstera('#155840', '#2f8056')], [24, 150, -128, 0.62, banana('#1f7049', '#4fa566')],
    [44, 158, -168, 0.42, blade('#2f8a52', '#7cc077')], [28, 128, -80, 0.5, blade('#2f8a52', '#7cc077')],
    [70, 66, -14, 0.46, blade('#1f7049', '#4fa566')], [78, 146, -166, 0.44, blade('#1f7049', '#4fa566')],
    [30, 62, 20, 0.95, flower('#f0604a', '#ffcf6b')], [50, 156, 10, 0.75, flower('#ffd9d2', '#f0604a')],
  ].map(([x, y, t, k, body]) => place(x, y, t, k * s, body)).join('');
  return `<g>${leaves(1)}</g><g transform="translate(448 4) scale(-1 1)">${leaves(1)}</g>`
    + `<path class="lift" d="${sign}" fill="${c.rim}"/>`
    + `<path d="M38 54 L411 47 L416 151 L33 155Z" fill="${c.deep}"/>`
    + `<path d="M42 58 L407 51 L412 147 L37 151Z" fill="none" stroke="${c.light}" stroke-width="1.500" stroke-dasharray="7 5" opacity="0.75"/>`
    + [[30, 62, 20, 0.95, flower('#f0604a', '#ffcf6b')], [420, 150, 40, 0.85, flower('#ffcf6b', '#f0604a')]].map((a) => place(...a)).join('');
}
