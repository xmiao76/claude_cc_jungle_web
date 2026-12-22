// The board: one picture of the whole 7 x 9 field, plus the four squares that
// belong to a side (traps and dens), which move when the board is flipped.
//
// One cell is 256 units. The field itself is the same after half a turn -- two
// ponds of 2 x 3 -- so the flipped board reuses it; only the dens and traps
// swap ends.

import { blade, flower, place, random, tuft } from './foliage.mjs';
import { LAND, RIVER, SIDES } from './palette.mjs';

export const CELL = 256;
export const COLS = 7;
export const ROWS = 9;
const GAP = 5;

const isWater = (c, r) => r >= 3 && r <= 5 && c !== 0 && c !== 3 && c !== 6;

/** A square with slightly hand-cut corners. */
function patch(c, r, fill, rng) {
  const x = c * CELL + GAP;
  const y = r * CELL + GAP;
  const s = CELL - GAP * 2;
  const j = () => rng.range(-2.4, 2.4);
  const k = 20;
  return `<path d="M${x + k} ${y + j()} L${x + s - k} ${y + j()} Q${x + s} ${y} ${x + s + j()} ${y + k} L${x + s + j()} ${y + s - k} Q${x + s} ${y + s} ${x + s - k} ${y + s + j()} L${x + k} ${y + s + j()} Q${x} ${y + s} ${x + j()} ${y + s - k} L${x + j()} ${y + k} Q${x} ${y} ${x + k} ${y + j()}Z" fill="${fill}" class="sheet"/>`;
}

function land(c, r, rng) {
  const base = (c + r) % 2 ? LAND.alt : LAND.base;
  let out = patch(c, r, base, rng);
  // Sparse growth, kept to the square's edges so a piece never sits on noise.
  const spots = [[44, 58], [214, 62], [42, 232], [212, 236], [126, 238]];
  for (const [dx, dy] of spots) {
    if (rng.next() < 0.45) {
      out += place(c * CELL + dx + rng.range(-8, 8), r * CELL + dy, rng.range(-10, 10), rng.range(0.7, 1.15),
        tuft(rng.next() < 0.35 ? LAND.light : LAND.blade));
    }
  }
  if (rng.next() < 0.24) {
    const [petal, heart] = rng.pick([['#fff3d6', '#f2a93b'], ['#f7b2a0', '#fff3d6'], ['#ffe27a', '#d9772b']]);
    out += place(c * CELL + rng.pick([38, 218]), r * CELL + rng.pick([36, 222]), rng.range(0, 72), rng.range(0.75, 1.0), flower(petal, heart));
  }
  return out;
}

/** A closed wavy outline around a rectangle: the edge of one sheet of water. */
function shore(x, y, w, h, amp, step, rng) {
  const pts = [];
  const run = (x0, y0, x1, y1, nx, ny) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    const count = Math.round(len / step);
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      const out = (i % 2 ? 1 : -1) * amp * rng.range(0.55, 1);
      pts.push([x0 + (x1 - x0) * t + nx * out, y0 + (y1 - y0) * t + ny * out]);
    }
  };
  run(x, y, x + w, y, 0, -1);
  run(x + w, y, x + w, y + h, 1, 0);
  run(x + w, y + h, x, y + h, 0, 1);
  run(x, y + h, x, y, -1, 0);
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const f = (p) => p.map((v) => v.toFixed(1)).join(' ');
  let d = `M${f(mid(pts.at(-1), pts[0]))}`;
  pts.forEach((p, i) => { d += `Q${f(p)} ${f(mid(p, pts[(i + 1) % pts.length]))}`; });
  return `${d}Z`;
}

const ripple = (x, y, w, colour, opacity, width = 7) => `<path d="M${x} ${y} q${w / 8} -11 ${w / 4} 0 t${w / 4} 0 t${w / 4} 0 t${w / 4} 0" stroke="${colour}" stroke-width="${width}" fill="none" stroke-linecap="round" opacity="${opacity}"/>`;

const lily = (rng) => `<path class="cut" d="M0 0 L25 -13 A28 28 0 1 0 25 13Z" fill="#4c9a57"/><path d="M0 0 L-22 -13 M0 0 L-27 0 M0 0 L-22 13" stroke="#8cc777" stroke-width="2.4"/>${rng.next() < 0.6 ? place(-3, -3, 0, 0.95, flower('#ffd9d2', '#ffe27a')) : ''}`;

function pond(col, rng) {
  const x = col * CELL;
  const y = 3 * CELL;
  const w = 2 * CELL;
  const h = 3 * CELL;
  const layers = [
    [2, '#5d8a3f', 5], [9, '#e6cf8c', 6], [20, RIVER.light, 6], [33, RIVER.mid, 7], [50, RIVER.deep, 8],
  ];
  let out = '';
  for (const [inset, fill, amp] of layers) {
    out += `<path class="${inset < 5 ? '' : 'well'}" d="${shore(x + inset, y + inset, w - 2 * inset, h - 2 * inset, amp, 62, rng)}" fill="${fill}"/>`;
  }
  // The squares of the pond stay countable: dashed foam where they meet.
  out += `<path d="M${x + CELL} ${y + 62} V${y + h - 62} M${x + 62} ${y + CELL} H${x + w - 62} M${x + 62} ${y + 2 * CELL} H${x + w - 62}" stroke="${RIVER.foam}" stroke-width="5" stroke-dasharray="20 20" stroke-linecap="round" opacity="0.38" fill="none"/>`;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 2; c++) {
      const ox = x + c * CELL;
      const oy = y + r * CELL;
      out += ripple(ox + rng.range(58, 78), oy + rng.range(76, 92), 96, RIVER.light, 0.75);
      out += ripple(ox + rng.range(92, 108), oy + rng.range(128, 142), 84, RIVER.foam, 0.5, 5.5);
      out += ripple(ox + rng.range(54, 74), oy + rng.range(180, 196), 104, RIVER.light, 0.65);
    }
  }
  out += place(x + 70, y + h - 74, 20, 1.15, lily(rng));
  out += place(x + 116, y + h - 52, 200, 0.72, lily(rng));
  out += place(x + w - 74, y + 70, 150, 1.1, lily(rng));
  // Reeds on the banks.
  for (const [rx, ry, t] of [[x + 14, y + 40, -14], [x + 26, y + 34, 8], [x + w - 14, y + h - 14, 12], [x + w - 30, y + h - 10, -8]]) {
    out += place(rx, ry, t, 0.52, blade('#3f8a4c', '#a7cf79', 14));
  }
  return out;
}

/** The whole field, without the sides' traps and dens. */
export function field() {
  const rng = random(20261221);
  const w = COLS * CELL;
  const h = ROWS * CELL;
  let out = `<filter id="well" x="-10%" y="-10%" width="120%" height="120%"><feDropShadow dx="0" dy="-5" stdDeviation="5" flood-color="#08222e" flood-opacity="0.5"/></filter><filter id="sheet" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="3" stdDeviation="2.5" flood-color="#17351c" flood-opacity="0.45"/></filter><style>.well{filter:url(#well)}.sheet{filter:url(#sheet)}</style>`;
  out += `<rect width="${w}" height="${h}" fill="${LAND.edge}"/>`;
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) if (!isWater(c, r)) out += land(c, r, rng);
  }
  return out + pond(1, rng) + pond(4, rng);
}

/** A trap: a pit whose paper teeth point inward, rimmed in its owner's colour. */
export function trap(side) {
  const c = SIDES[side];
  const teeth = (r1, r2, count, turn) => {
    const pts = [];
    for (let i = 0; i < count * 2; i++) {
      const a = (Math.PI * i) / count + turn;
      const r = i % 2 ? r2 : r1;
      pts.push(`${(128 + r * Math.cos(a)).toFixed(1)} ${(128 + r * Math.sin(a)).toFixed(1)}`);
    }
    return `M${pts.join('L')}Z`;
  };
  const ring = 'M128 24 A104 104 0 1 0 128 232 A104 104 0 1 0 128 24Z';
  return `<filter id="well" x="-20%" y="-20%" width="140%" height="140%"><feDropShadow dx="0" dy="-4" stdDeviation="4" flood-color="#1b0d05" flood-opacity="0.6"/></filter><style>.well{filter:url(#well)}</style>`
    + `<rect x="${GAP}" y="${GAP}" width="${CELL - GAP * 2}" height="${CELL - GAP * 2}" rx="18" fill="#c99a5b"/>`
    + `<path d="M5 86 H251 M5 170 H251 M86 5 V251 M170 5 V251" stroke="#b58447" stroke-width="7" opacity="0.7"/>`
    + `<path class="cut" d="${ring}" fill="${c.rim}"/><path d="${ring}" fill="none" stroke="${c.light}" stroke-width="4" transform="translate(5 5) scale(0.961)"/>`
    + `<circle class="well" cx="128" cy="128" r="90" fill="#4a2814"/>`
    + `<circle class="well" cx="128" cy="128" r="52" fill="#1c0e09"/>`
    + `<path class="cut" fill-rule="evenodd" d="M128 38 A90 90 0 1 0 128 218 A90 90 0 1 0 128 38Z ${teeth(84, 50, 12, Math.PI / 24)}" fill="#e9bd72"/>`
    + `<path fill-rule="evenodd" d="M128 38 A90 90 0 1 0 128 218 A90 90 0 1 0 128 38Z M128 46 A82 82 0 1 1 128 210 A82 82 0 1 1 128 46Z" fill="#b9823f"/>`;
}

/** A den: a cave of nested arches in its owner's colour, light inside. */
export function den(side) {
  const c = SIDES[side];
  const arch = (r, top, fill, cls = 'cut') => `<path class="${cls}" d="M${128 - r} 236 V${top + r} A${r} ${r} 0 0 1 ${128 + r} ${top + r} V236Z" fill="${fill}"/>`;
  const rays = Array.from({ length: 7 }, (_, i) => {
    const a = Math.PI + (Math.PI * (i + 0.5)) / 7;
    const p = (r, t) => `${(128 + r * Math.cos(a + t)).toFixed(1)} ${(150 + r * Math.sin(a + t)).toFixed(1)}`;
    return `M${p(20, 0)}L${p(74, -0.1)}L${p(74, 0.1)}Z`;
  }).join('');
  return `<rect x="${GAP}" y="${GAP}" width="${CELL - GAP * 2}" height="${CELL - GAP * 2}" rx="18" fill="${c.deep}"/>`
    + `<path d="M5 200 L40 176 L70 196 L112 170 L150 196 L190 172 L222 198 L251 180 V233 Q251 251 233 251 H23 Q5 251 5 233Z" fill="#06201c" opacity="0.28"/>`
    + arch(104, 18, c.rim) + arch(84, 40, c.light) + arch(66, 60, '#ffcf6b') + arch(50, 78, '#fff0b8')
    + `<path d="${rays}" fill="#f2a93b" opacity="0.55"/>`
    + `<path class="cut" d="M128 104 L136.500 126 L160 127.500 L141.500 142 L148 165 L128 152 L108 165 L114.500 142 L96 127.500 L119.500 126Z" fill="${c.rim}"/>`
    + `<path class="cut" d="M18 236 H238 V246 Q238 250 232 250 H24 Q18 250 18 246Z" fill="${c.deep}"/>`
    + [[30, 60, -38, 0.6], [16, 96, -64, 0.5], [226, 60, 38, 0.6], [240, 96, 64, 0.5]].map(([x, y, t, s]) => place(x, y, t, s, blade('#2f8a52', '#a7cf79'))).join('');
}
