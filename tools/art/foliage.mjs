// Leaves, grass and flowers cut from paper, and a seeded random source so the
// same art comes out of every run.

export function random(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => Math.floor(lo + (hi - lo + 1) * next()),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

const n = (v) => v.toFixed(1);
export const place = (x, y, turn, scale, body) => `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(turn)}) scale(${scale.toFixed(3)})">${body}</g>`;

// Every leaf grows from (0,0) straight up to about (0,-100).

/** A plain pointed leaf with a crease. */
export const blade = (fill, vein, width = 26) => `<path class="cut" d="M0 0 C${width} -22 ${width} -66 0 -100 C${-width} -66 ${-width} -22 0 0Z" fill="${fill}"/>`
  + `<path d="M0 0 C${width} -22 ${width} -66 0 -100Z" fill="#06201c" opacity="0.14"/>`
  + `<path d="M0 -4 V-90" stroke="${vein}" stroke-width="2" stroke-linecap="round" fill="none"/>`;

/** A monstera leaf: a heart with deep cuts. */
export function monstera(fill, vein) {
  const half = 'M0 6 C18 14 44 8 56 -8 L34 -14 L64 -18 C70 -30 70 -42 66 -52 L36 -36 L61 -62 C56 -76 46 -88 36 -94 L22 -58 L26 -100 C16 -108 8 -112 0 -116Z';
  return `<path class="cut" d="${half} M0 6 C-18 14 -44 8 -56 -8 L-34 -14 L-64 -18 C-70 -30 -70 -42 -66 -52 L-36 -36 L-61 -62 C-56 -76 -46 -88 -36 -94 L-22 -58 L-26 -100 C-16 -108 -8 -112 0 -116Z" fill="${fill}"/>`
    + `<path d="${half}" fill="#06201c" opacity="0.13"/>`
    + `<path d="M0 4 V-104 M0 -18 L30 -24 M0 -18 L-30 -24 M0 -44 L28 -56 M0 -44 L-28 -56 M0 -68 L18 -84 M0 -68 L-18 -84" stroke="${vein}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
}

/** A palm frond: a spine with paired fingers, longest in the middle. */
export function frond(fill, vein, fingers = 11) {
  let d = '';
  for (let i = 0; i < fingers; i++) {
    const y = -8 - (i * 84) / fingers;
    const len = 50 * Math.sin(Math.PI * ((i + 1.6) / (fingers + 1.6))) + 10;
    const drop = 16 - i * 2.4;
    d += `M0 ${n(y)} Q${n(len * 0.55)} ${n(y - 15)} ${n(len)} ${n(y + drop - 8)} Q${n(len * 0.5)} ${n(y - 2)} 0 ${n(y + 7)}Z`;
    d += `M0 ${n(y)} Q${n(-len * 0.55)} ${n(y - 15)} ${n(-len)} ${n(y + drop - 8)} Q${n(-len * 0.5)} ${n(y - 2)} 0 ${n(y + 7)}Z`;
  }
  return `<path class="cut" d="${d}M-2.500 0 L0 -108 L2.500 0Z" fill="${fill}"/><path d="M0 0 V-96" stroke="${vein}" stroke-width="2" fill="none"/>`;
}

/** A broad banana leaf with torn edges. */
export const banana = (fill, vein) => `<path class="cut" d="M0 0 C22 -8 32 -22 35 -36 L24 -36 L36 -44 C37 -56 35 -64 33 -70 L21 -66 L31 -78 C24 -98 10 -112 0 -118 C-10 -112 -24 -98 -31 -78 L-20 -80 L-34 -68 C-36 -60 -37 -50 -36 -42 L-25 -46 L-35 -34 C-32 -20 -22 -8 0 0Z" fill="${fill}"/>`
  + `<path d="M0 0 C22 -8 32 -22 35 -36 L24 -36 L36 -44 C37 -56 35 -64 33 -70 L21 -66 L31 -78 C24 -98 10 -112 0 -118Z" fill="#06201c" opacity="0.13"/>`
  + `<path d="M0 0 V-110" stroke="${vein}" stroke-width="3" stroke-linecap="round" fill="none"/>`;

/** A tuft of grass. */
export const tuft = (fill) => `<path d="M-14 0 L-20 -20 L-8 -4 L-6 -30 L2 -4 L12 -24 L10 0Z" fill="${fill}"/>`;

/** A small five-petal flower. */
export function flower(petal, heart) {
  let d = '';
  for (let i = 0; i < 5; i++) d += `<ellipse cx="0" cy="-9" rx="6" ry="9" fill="${petal}" transform="rotate(${i * 72})"/>`;
  return `<g class="cut">${d}</g><circle r="5" fill="${heart}"/>`;
}
