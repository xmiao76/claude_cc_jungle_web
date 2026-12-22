// "Jungle Cut": the display face, cut with scissors.
//
// Capitals, figures and a little punctuation, every glyph a handful of straight
// cuts that are never quite parallel. Drawn for this game (no outside font);
// `buildFont()` writes it as a TrueType file that the site loads with
// @font-face and the Arena renderer rasterises at build time.
//
// Coordinates: y down, cap height 0-100. The first contour is the letter's
// outline, "o" contours are further solid parts, the rest are holes.

const P = (s) => s.trim().split(/\s+/).map((p) => p.split(',').map(Number));

const GLYPHS = {
  A: ['28,2 66,0 96,100 66,99 61,79 35,80 30,100 0,98', '48,30 57,58 40,59'],
  B: ['3,1 56,0 79,14 80,36 68,48 86,60 85,84 62,100 2,98', '32,23 49,23 50,37 32,38', '32,60 53,59 55,76 32,77'],
  C: ['30,0 66,1 84,18 80,40 54,38 52,26 38,27 30,38 31,64 40,75 54,74 57,62 84,64 82,84 64,100 28,99 3,78 1,24'],
  D: ['3,2 50,0 82,26 84,72 52,99 1,100', '32,26 44,26 53,38 53,62 44,74 32,74'],
  E: ['3,0 74,2 73,28 33,27 33,38 66,38 65,61 32,60 32,74 76,73 74,99 1,100'],
  F: ['3,1 74,0 72,27 33,28 33,42 66,43 65,67 33,66 34,99 2,100'],
  G: ['30,1 68,0 86,16 82,36 56,37 52,26 38,27 30,40 31,62 40,74 56,73 57,65 46,65 46,46 88,45 87,98 62,100 60,92 48,100 26,99 3,80 1,24'],
  H: ['3,0 33,2 33,36 56,37 56,1 87,0 86,100 56,98 57,64 33,63 34,100 1,98'],
  I: ['2,2 34,0 33,99 3,100'],
  J: ['36,1 68,0 67,72 50,99 18,100 0,78 2,60 30,58 32,70 37,64'],
  K: ['3,1 33,0 33,36 54,1 90,3 62,46 93,98 57,100 36,64 33,99 1,98'],
  L: ['3,0 34,2 33,71 72,70 74,98 1,100'],
  M: ['3,100 5,1 36,0 56,42 76,2 108,0 110,99 81,100 80,50 64,80 47,81 32,50 31,98'],
  N: ['2,99 4,0 34,1 60,48 59,0 88,2 87,100 58,98 32,52 31,100'],
  O: ['30,1 64,0 90,26 89,74 62,100 28,98 1,74 2,26', '40,27 52,27 60,38 60,62 52,73 40,73 31,62 31,38'],
  P: ['3,0 60,1 84,20 83,48 60,68 33,67 34,100 1,98', '33,26 47,26 53,33 53,40 47,44 33,43'],
  Q: ['30,1 64,0 90,26 89,70 82,80 96,94 78,108 62,97 28,98 1,74 2,26', '40,27 52,27 60,38 60,62 52,73 40,73 31,62 31,38'],
  R: ['3,1 60,0 84,19 82,44 68,56 92,99 58,100 40,66 33,66 33,99 1,98', '33,25 47,25 53,32 53,39 47,43 33,42'],
  S: ['28,0 62,1 80,18 76,37 50,35 46,25 36,25 32,32 40,39 64,44 82,60 80,84 60,100 22,99 0,80 4,60 31,62 34,74 46,75 51,68 44,61 20,55 3,40 5,18'],
  T: ['0,2 84,0 83,28 58,27 57,100 26,98 27,28 1,29'],
  U: ['2,0 33,2 32,64 38,73 50,73 56,64 55,1 87,0 86,76 64,100 24,99 1,76'],
  V: ['0,1 33,0 48,58 62,2 94,0 64,100 30,98'],
  W: ['0,2 30,0 40,52 52,8 76,7 88,52 97,0 128,2 106,100 76,99 64,58 52,100 22,98'],
  X: ['2,1 37,0 48,26 60,1 94,2 66,48 96,99 60,100 47,72 34,99 0,98 30,50'],
  Y: ['0,0 34,2 47,32 61,0 94,1 62,58 63,99 31,100 32,58'],
  Z: ['4,2 82,0 80,28 42,72 82,71 81,100 0,98 2,72 40,28 4,29'],
  0: ['26,0 54,1 78,26 77,75 54,100 24,99 1,74 2,25', '34,27 45,27 50,38 50,62 45,73 34,73 29,62 29,38'],
  1: ['0,22 28,0 50,1 49,100 19,98 20,38 4,42'],
  2: ['4,18 26,0 56,1 76,18 74,42 44,73 78,72 76,100 0,98 2,74 44,36 45,28 36,25 30,36 2,34'],
  3: ['4,2 72,0 74,22 54,40 76,54 75,82 54,100 18,98 0,82 4,64 30,64 34,74 44,74 47,66 40,58 22,58 22,40 38,26 5,27'],
  4: ['34,0 64,2 62,50 76,50 75,74 62,74 63,100 35,98 35,75 0,76 0,54', '35,36 25,52 35,52'],
  5: ['6,0 70,1 69,26 33,27 33,36 54,35 76,52 75,80 54,100 16,98 0,82 3,64 30,63 34,74 44,74 48,66 46,58 38,55 26,62 4,58'],
  6: ['48,0 66,12 38,38 56,37 76,54 75,80 54,100 24,99 1,80 2,50', '34,58 44,58 48,64 47,71 42,76 34,76 29,70 29,63'],
  7: ['2,1 74,0 73,26 44,100 12,98 40,28 3,29'],
  8: ['24,0 54,1 72,16 70,36 58,47 76,60 75,84 56,100 22,99 1,82 2,60 17,47 5,35 6,15', '32,20 44,20 46,31 38,36 31,30', '32,62 45,62 48,71 43,78 33,78 28,70'],
  9: ['29,100 11,88 39,62 21,63 1,46 2,20 23,0 53,1 76,20 75,50', '43,42 33,42 29,36 30,29 35,24 43,24 48,30 48,37'],
  '!': ['2,0 34,2 28,64 10,65', 'o 6,74 32,73 30,100 4,99'],
  '?': ['2,14 26,0 54,1 72,18 70,40 48,54 46,64 20,65 20,46 42,32 40,25 32,24 28,34 0,32', 'o 20,74 46,73 45,100 19,99'],
  '.': ['2,72 30,73 29,100 1,99'],
  ',': ['4,72 32,73 24,114 4,112'],
  '-': ['2,40 44,38 43,62 1,61'],
  '\u00b7': ['2,38 28,37 29,62 3,63'],
  "'": ['4,0 28,2 22,36 8,35'],
  ':': ['3,28 29,27 30,52 2,53', 'o 2,73 28,72 29,98 3,99'],
  '/': ['34,0 60,1 28,108 2,107'],
};

const UPM = 1000;
const SCALE = 7; // cap height 700
const SIDE_BEARING = 26;
const SPACE_ADVANCE = 300;
const ASCENT = 820;
const DESCENT = -200;

const area = (pts) => pts.reduce((a, [x, y], i) => {
  const [nx, ny] = pts[(i + 1) % pts.length];
  return a + x * ny - nx * y;
}, 0) / 2;

/** Glyph contours in font units (y up), outlines clockwise, holes the other way. */
function outline(parts) {
  return parts.map((part, i) => {
    const solid = i === 0 || part.startsWith('o ');
    const pts = P(part.replace(/^o /, '')).map(([x, y]) => [Math.round(x * SCALE + SIDE_BEARING), Math.round((100 - y) * SCALE)]);
    const clockwise = area(pts) < 0;
    return clockwise === solid ? pts : [...pts].reverse();
  });
}

class Bytes {
  constructor() { this.b = []; }
  u8(v) { this.b.push(v & 255); return this; }
  u16(v) { return this.u8(v >> 8).u8(v); }
  u32(v) { return this.u16(Math.floor(v / 65536) & 0xffff).u16(v & 0xffff); }
  raw(list) { for (const v of list) this.b.push(v & 255); return this; }
  pad(n) { while (this.b.length % n) this.b.push(0); return this; }
}

function glyfEntry(contours) {
  const w = new Bytes();
  const all = contours.flat();
  const xs = all.map((p) => p[0]);
  const ys = all.map((p) => p[1]);
  const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  w.u16(contours.length);
  box.forEach((v) => w.u16(v));
  let end = -1;
  for (const c of contours) { end += c.length; w.u16(end); }
  w.u16(0);
  all.forEach(() => w.u8(1)); // on-curve, 16-bit deltas
  for (const axis of [0, 1]) {
    let prev = 0;
    for (const p of all) { w.u16(p[axis] - prev); prev = p[axis]; }
  }
  return { bytes: w.pad(4).b, box, points: all.length, contours: contours.length };
}

function nameTable(strings) {
  const w = new Bytes();
  const records = [];
  const data = [];
  for (const [id, text] of strings) {
    const utf16 = [...text].flatMap((ch) => [ch.charCodeAt(0) >> 8, ch.charCodeAt(0) & 255]);
    records.push([id, utf16.length, data.length]);
    data.push(...utf16);
  }
  w.u16(0).u16(records.length).u16(6 + records.length * 12);
  for (const [id, len, off] of records) w.u16(3).u16(1).u16(0x409).u16(id).u16(len).u16(off);
  return w.raw(data).b;
}

function cmapTable(map) {
  const codes = [...map.keys()].sort((a, b) => a - b);
  const segs = codes.map((c) => [c, c, (map.get(c) - c) & 0xffff]);
  segs.push([0xffff, 0xffff, 1]);
  const n = segs.length;
  const pow = Math.floor(Math.log2(n));
  const w = new Bytes();
  w.u16(0).u16(1).u16(3).u16(1).u32(12);
  w.u16(4).u16(16 + n * 8).u16(0).u16(n * 2).u16(2 ** (pow + 1)).u16(pow).u16(n * 2 - 2 ** (pow + 1));
  segs.forEach((s) => w.u16(s[1]));
  w.u16(0);
  segs.forEach((s) => w.u16(s[0]));
  segs.forEach((s) => w.u16(s[2]));
  segs.forEach(() => w.u16(0));
  return w.b;
}

/** The face as a TrueType file. Lower case maps to the capitals. */
export function buildFont() {
  const glyphs = [{ bytes: [], advance: 500, lsb: 0, box: [0, 0, 0, 0], points: 0, contours: 0 },
    { bytes: [], advance: SPACE_ADVANCE, lsb: 0, box: [0, 0, 0, 0], points: 0, contours: 0 }];
  const map = new Map([[32, 1], [160, 1]]);
  for (const [ch, parts] of Object.entries(GLYPHS)) {
    const g = glyfEntry(outline(parts));
    map.set(ch.charCodeAt(0), glyphs.length);
    if (/[A-Z]/.test(ch)) map.set(ch.toLowerCase().charCodeAt(0), glyphs.length);
    glyphs.push({ ...g, advance: g.box[2] + SIDE_BEARING, lsb: g.box[0] });
  }
  const glyf = new Bytes();
  const loca = new Bytes();
  const hmtx = new Bytes();
  for (const g of glyphs) {
    loca.u32(glyf.b.length);
    glyf.raw(g.bytes);
    hmtx.u16(g.advance).u16(g.lsb);
  }
  loca.u32(glyf.b.length);
  const boxes = glyphs.map((g) => g.box);
  const [x0, y0, x1, y1] = [0, 1, 2, 3].map((i) => (i < 2 ? Math.min : Math.max)(...boxes.map((b) => b[i])));
  const maxAdvance = Math.max(...glyphs.map((g) => g.advance));

  const head = new Bytes().u32(0x10000).u32(0x10000).u32(0).u32(0x5f0f3cf5).u16(3).u16(UPM)
    .raw(Array(16).fill(0)).u16(x0).u16(y0).u16(x1).u16(y1).u16(1).u16(8).u16(2).u16(1).u16(0);
  const hhea = new Bytes().u32(0x10000).u16(ASCENT).u16(DESCENT).u16(0).u16(maxAdvance).u16(x0).u16(0).u16(x1)
    .u16(1).u16(0).u16(0).raw(Array(8).fill(0)).u16(0).u16(glyphs.length);
  const maxp = new Bytes().u32(0x10000).u16(glyphs.length).u16(Math.max(...glyphs.map((g) => g.points)))
    .u16(Math.max(...glyphs.map((g) => g.contours))).u16(0).u16(0).u16(1).raw(Array(16).fill(0));
  const os2 = new Bytes().u16(4).u16(600).u16(900).u16(5).u16(0)
    .u16(650).u16(600).u16(0).u16(75).u16(650).u16(600).u16(0).u16(350).u16(50).u16(300).u16(0)
    .raw([2, 0, 0, 0, 0, 0, 0, 0, 0, 0]).u32(1).u32(0).u32(0).u32(0).raw([0x4a, 0x43, 0x55, 0x54])
    .u16(0x40).u16(32).u16(0xb7).u16(ASCENT).u16(DESCENT).u16(0).u16(ASCENT).u16(-DESCENT).u32(1).u32(0)
    .u16(700).u16(700).u16(0).u16(32).u16(1);
  const post = new Bytes().u32(0x30000).u32(0).u16(-100).u16(50).u32(0).raw(Array(16).fill(0));
  const tables = {
    'OS/2': os2.b,
    cmap: cmapTable(map),
    glyf: glyf.b,
    head: head.b,
    hhea: hhea.b,
    hmtx: hmtx.b,
    loca: loca.b,
    maxp: maxp.b,
    name: nameTable([[1, 'Jungle Cut'], [2, 'Regular'], [3, 'Jungle Cut 1.0'], [4, 'Jungle Cut'], [5, 'Version 1.0'], [6, 'JungleCut-Regular']]),
    post: post.b,
  };
  return assemble(tables);
}

const checksum = (bytes) => {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 4) {
    sum = (sum + (((bytes[i] << 24) | ((bytes[i + 1] ?? 0) << 16) | ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0)) >>> 0)) >>> 0;
  }
  return sum;
};

function assemble(tables) {
  const names = Object.keys(tables).sort();
  const pow = Math.floor(Math.log2(names.length));
  const w = new Bytes().u32(0x10000).u16(names.length).u16(16 * 2 ** pow).u16(pow).u16(names.length * 16 - 16 * 2 ** pow);
  let offset = 12 + names.length * 16;
  let headAt = 0;
  for (const tag of names) {
    const t = tables[tag];
    if (tag === 'head') headAt = offset;
    w.raw([...tag].map((c) => c.charCodeAt(0))).u32(checksum(t)).u32(offset).u32(t.length);
    offset += Math.ceil(t.length / 4) * 4;
  }
  for (const tag of names) w.raw(tables[tag]).pad(4);
  const out = Buffer.from(w.b);
  out.writeUInt32BE((0xb1b0afba - checksum(out)) >>> 0, headAt + 8);
  return out;
}

/** The same letters as SVG path data, one path per letter, for art. */
export function letterPaths(text) {
  let x = 0;
  return [...text].map((ch) => {
    if (ch === ' ') { x += 34; return null; }
    const contours = GLYPHS[ch].map((part) => P(part.replace(/^o /, '')));
    const width = Math.max(...contours.flat().map((p) => p[0]));
    const d = contours.map((c) => `M${c.map((p) => p.join(' ')).join('L')}Z`).join('');
    const out = { ch, d, x, width };
    x += width + 7;
    return out;
  }).filter(Boolean);
}
