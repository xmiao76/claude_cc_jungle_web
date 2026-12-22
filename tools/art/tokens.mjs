// A playing piece: a cut-paper token with the animal's head and a name plaque.
//
// One token fills one 256 x 256 board cell. The two sides differ in shape as
// well as colour -- red tokens have a scalloped rim, blue ones a notched, angular
// rim -- so they can be told apart without colour vision. The plaque is left
// blank: the board writes the animal's name on it at its own resolution.

import { ANIMALS } from './animals.mjs';
import { SIDES } from './palette.mjs';

export const CELL = 256;
export const PLAQUE = { x: 15, y: 197, w: 226, h: 47 };
const CX = 128;
const CY = 117;

function scallops(r, bump, n) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = (2 * Math.PI * i) / n - Math.PI / 2;
    pts.push([CX + r * Math.cos(a), CY + r * Math.sin(a)]);
  }
  return `M${pts[0].map((v) => v.toFixed(1)).join(' ')}${pts.slice(1).map((p) => `A${bump} ${bump} 0 0 1 ${p.map((v) => v.toFixed(1)).join(' ')}`).join('')}Z`;
}

function cogs(outer, inner, n) {
  const pts = [];
  for (let i = 0; i < n; i++) {
    const at = (r, turn) => {
      const a = (2 * Math.PI * (i + turn)) / n - Math.PI / 2;
      return `${(CX + r * Math.cos(a)).toFixed(1)} ${(CY + r * Math.sin(a)).toFixed(1)}`;
    };
    pts.push(at(outer, -0.29), at(outer, 0.29), at(inner, 0.5));
  }
  return `M${pts.join('L')}Z`;
}

const RIMS = { red: scallops(100, 13.6, 24), blue: cogs(111, 101, 16) };

// How large each head is drawn, and where: big animals look big.
const FIT = {
  rat: [0.92, 0], cat: [0.95, 0], dog: [0.95, -2], wolf: [0.96, 1],
  leopard: [1.03, 2], tiger: [1.0, 2], lion: [0.99, 1], elephant: [1.03, 0],
};

const { x: px, y: py, w: pw, h: ph } = PLAQUE;
const PLAQUES = {
  red: `M${px + 14} ${py} H${px + pw - 14} Q${px + pw} ${py} ${px + pw} ${py + 14} V${py + ph - 14} Q${px + pw} ${py + ph} ${px + pw - 14} ${py + ph} H${px + 14} Q${px} ${py + ph} ${px} ${py + ph - 14} V${py + 14} Q${px} ${py} ${px + 14} ${py}Z`,
  blue: `M${px + 13} ${py} H${px + pw - 13} L${px + pw} ${py + 13} V${py + ph - 13} L${px + pw - 13} ${py + ph} H${px + 13} L${px} ${py + ph - 13} V${py + 13}Z`,
};

export function token(animal, side) {
  const c = SIDES[side];
  const [scale, dy] = FIT[animal];
  const head = `translate(${CX - 100 * scale} ${CY - 100 * scale + dy}) scale(${scale})`;
  return `<path class="lift" d="${RIMS[side]}" fill="${c.rim}"/>`
    + `<circle cx="${CX}" cy="${CY}" r="93" fill="${c.deep}"/>`
    + `<circle cx="${CX}" cy="${CY + 1.5}" r="89.500" fill="${c.face}"/>`
    + `<g transform="${head}">${ANIMALS[animal]()}</g>`
    + `<path class="cut" d="${PLAQUES[side]}" fill="${c.deep}"/>`
    + `<path d="${PLAQUES[side]}" fill="none" stroke="${c.light}" stroke-width="3" opacity="0.65" transform="translate(${CX} ${py + ph / 2}) scale(0.968 0.86) translate(${-CX} ${-(py + ph / 2)})"/>`;
}
