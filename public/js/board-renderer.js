// Canvas renderer: the field, the pieces, the marks and the animations.
//
// All engine coordinates are unflipped; flipping happens only in the
// board->pixel mapping. The Arena entrant draws the same art with the same
// geometry in rust/crates/jungle-render: change the two together.

import { COLS, ROWS, boardToPixel, pieceAnimal, pieceSide } from './coords.js';
import { captureMark, cursorMark, lastMoveMark, moveMark, selectionMark } from './board-marks.js';
import { landing, scraps, splash } from './board-effects.js';

const SLIDE_MS = 240;
const LEAP_MS = 460;
const CALM_MS = 90; // with reduced motion
const RIVER_REDRAW_MS = 90;

// Terrain map. TERRAIN[row][col]: 0 land, 1 river, 2 trap, 3 den.
export const TERRAIN = (() => {
  const t = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
  for (const [c, r] of [[1, 3], [2, 3], [1, 4], [2, 4], [1, 5], [2, 5],
                        [4, 3], [5, 3], [4, 4], [5, 4], [4, 5], [5, 5]]) t[r][c] = 1;
  for (const [c, r] of [[2, 0], [4, 0], [3, 1], [2, 8], [4, 8], [3, 7]]) t[r][c] = 2;
  t[0][3] = 3;   // Blue's den (top, square 3)
  t[8][3] = 3;   // Red's den (bottom, square 59)
  return t;
})();

const isRiver = (c, r) => TERRAIN[r][c] === 1;
const sideOfRow = (r) => (r < ROWS / 2 ? 'blue' : 'red');
const title = (s) => s[0].toUpperCase() + s.slice(1);

/** Draw `img` scaled down in halving steps: no aliasing at any board size. */
function shrink(img, w, h) {
  let source = img;
  let sw = img.naturalWidth || img.width;
  let sh = img.naturalHeight || img.height;
  for (;;) {
    const nw = sw / 2 > w ? Math.round(sw / 2) : w;
    const nh = sh / 2 > h ? Math.round(sh / 2) : h;
    const canvas = document.createElement('canvas');
    canvas.width = nw;
    canvas.height = nh;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, nw, nh);
    if (nw === w && nh === h) return canvas;
    [source, sw, sh] = [canvas, nw, nh];
  }
}

export class BoardRenderer {
  constructor(canvas, assets, { calm = false } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.assets = assets;         // assets.js
    this.calm = calm;             // prefers-reduced-motion
    this.cellSize = 64;
    this.state = null;            // last engine state snapshot
    this.selected = null;         // [col, row] | null
    this.targets = [];            // legal moves for the selected piece
    this.hover = null;            // [col, row] of a piece the player could pick up
    this.cursor = null;           // [col, row] of the keyboard's marker
    this._flipped = false;
    this._ground = null;          // the field at the current size and orientation
    this._sprites = new Map();    // tokens at the current size
    this._move = null;            // { pid, victim, from, to, start, ms, leap }
    this._effects = [];
    this._drawnAt = 0;
  }

  get flipped() { return this._flipped; }

  set flipped(value) {
    this._flipped = value;
    this._ground = null;
  }

  resize(cellSize) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    this.cellSize = cellSize;
    this._dpr = dpr;
    this.canvas.width = Math.round(COLS * cellSize * dpr);
    this.canvas.height = Math.round(ROWS * cellSize * dpr);
    this.canvas.style.width = `${COLS * cellSize}px`;
    this.canvas.style.height = `${ROWS * cellSize}px`;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._ground = null;
    this._sprites.clear();
  }

  // -- animation ------------------------------------------------------------

  /** Animate `move` (already on the board in `state`) by the piece `pid`. */
  animateMove(pid, move, now = performance.now()) {
    const leap = Math.abs(move.tc - move.fc) + Math.abs(move.tr - move.fr) > 1;
    const ms = this.calm ? CALM_MS : leap ? LEAP_MS : SLIDE_MS;
    this._move = { pid, victim: move.captured, from: [move.fc, move.fr], to: [move.tc, move.tr], start: now, ms, leap };
    if (this.calm) return;
    const [x, y] = this._centre(move.tc, move.tr);
    const arrive = now + ms * 0.72;
    if (move.captured) this._effects.push(scraps(x, y, this.cellSize, pieceSide(move.captured), arrive));
    if (isRiver(move.tc, move.tr)) this._effects.push(splash(x, y, this.cellSize, arrive));
    if (leap) this._effects.push(landing(x, y, this.cellSize, now + ms * 0.9));
  }

  hasActiveAnimation(now = performance.now()) {
    return !!this._move && now - this._move.start < this._move.ms;
  }

  clearAnimations() {
    this._move = null;
    this._effects = [];
  }

  _centre(col, row) {
    const [x, y] = boardToPixel(col, row, this.cellSize, this._flipped);
    return [x + this.cellSize / 2, y + this.cellSize / 2];
  }

  // -- the frame ------------------------------------------------------------

  draw(now = performance.now()) {
    const { ctx, cellSize: cs } = this;
    if (this._move && now - this._move.start >= this._move.ms) this._move = null;
    this._effects = this._effects.filter((e) => now - e.start < e.ms);
    const pulse = this.calm ? 0 : (1 + Math.sin(now / 260)) / 2;

    ctx.drawImage(this._groundLayer(), 0, 0, COLS * cs, ROWS * cs);
    if (!this.calm) this._drawRiver(now);
    this._drawLastMove();
    if (this.selected) selectionMark(ctx, ...this._corner(...this.selected), cs, pulse);
    for (const m of this.targets) if (m.captured) captureMark(ctx, ...this._corner(m.tc, m.tr), cs, pulse);
    this._drawPieces(pulse);
    for (const m of this.targets) if (!m.captured) moveMark(ctx, ...this._corner(m.tc, m.tr), cs, pulse);
    if (this.cursor) cursorMark(ctx, ...this._corner(...this.cursor), cs);
    if (this._move) this._drawMove(now);
    for (const e of this._effects) if (now >= e.start) e.draw(ctx, (now - e.start) / e.ms);
    this._drawnAt = now;
  }

  /** Whether anything has to move on its own right now (for the frame loop). */
  needsFrame(now = performance.now()) {
    return !!this._move || this._effects.length > 0 || this.targets.length > 0
      || (!this.calm && now - this._drawnAt >= RIVER_REDRAW_MS);
  }

  _corner(col, row) {
    return boardToPixel(col, row, this.cellSize, this._flipped);
  }

  /** The field with both sides' dens and traps, redrawn only when it changes. */
  _groundLayer() {
    if (this._ground) return this._ground;
    const { width: w, height: h } = this.canvas;
    const cell = w / COLS;
    const { field } = this.assets.board;
    const layer = field ? shrink(field, w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = layer.getContext('2d');
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const kind = TERRAIN[r][c];
        const [x, y] = boardToPixel(c, r, cell, this._flipped);
        const img = kind >= 2 ? this.assets.board[`${kind === 2 ? 'trap' : 'den'}_${sideOfRow(r)}`] : null;
        if (img) ctx.drawImage(shrink(img, Math.ceil(cell), Math.ceil(cell)), x, y, cell, cell);
        else if (!field || kind >= 2) {
          ctx.fillStyle = ['#a3c668', '#14698f', '#c99a5b', '#ffcf6b'][kind];
          ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
        }
      }
    }
    this._ground = layer;
    return layer;
  }

  /** Light drifting over the two ponds. */
  _drawRiver(now) {
    const { ctx, cellSize: cs } = this;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = cs * 0.028;
    for (let i = 0; i < 12; i++) {
      const phase = (now / 5200 + i * 0.381) % 1;
      const x = (i % 2 ? 4 : 1) * cs + cs * (0.35 + ((i * 0.37) % 1) * 0.95) + phase * cs * 0.3;
      const y = 3 * cs + cs * (0.35 + ((i * 0.618) % 1) * 2.35);
      ctx.strokeStyle = `rgba(233, 255, 250, ${0.5 * Math.sin(Math.PI * phase)})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + cs * 0.09, y - cs * 0.05, x + cs * 0.18, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  _drawLastMove() {
    const last = this.state?.lastMove;
    if (!last) return;
    lastMoveMark(this.ctx, ...this._corner(last.fc, last.fr), this.cellSize, false);
    lastMoveMark(this.ctx, ...this._corner(last.tc, last.tr), this.cellSize, true);
  }

  _drawPieces(pulse) {
    if (!this.state) return;
    const isAt = (sq, c, r) => !!sq && sq[0] === c && sq[1] === r;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const pid = this.state.board[r][c];
        if (pid === 0 || (this._move && isAt(this._move.to, c, r))) continue;
        const [x, y] = this._corner(c, r);
        let lift = 0;
        if (isAt(this.selected, c, r)) lift = 0.45 + 0.12 * pulse;
        else if (isAt(this.hover, c, r)) lift = 0.3;
        if (isRiver(c, r)) this._drawWake(x, y, pulse);
        this._drawPiece(pid, x, y, lift);
      }
    }
  }

  /** The ring of water round a swimming rat. */
  _drawWake(x, y, pulse) {
    const { ctx, cellSize: cs } = this;
    ctx.beginPath();
    ctx.ellipse(x + cs / 2, y + cs * 0.5, cs * (0.49 + 0.015 * pulse), cs * (0.47 + 0.015 * pulse), 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(69, 170, 192, 0.55)';
    ctx.fill();
    ctx.lineWidth = cs * 0.025;
    ctx.strokeStyle = 'rgba(201, 238, 233, 0.9)';
    ctx.stroke();
  }

  _drawMove(now) {
    const { from, to, pid, victim, start, ms, leap } = this._move;
    const t = Math.min(Math.max((now - start) / ms, 0), 1);
    const ease = t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    const [fx, fy] = this._corner(...from);
    const [tx, ty] = this._corner(...to);
    if (victim && t < 0.72) this._drawPiece(victim, tx, ty, 0);
    const lift = Math.sin(Math.PI * t) * (leap ? 2.1 : 0.55);
    this._drawPiece(pid, fx + (tx - fx) * ease, fy + (ty - fy) * ease, lift);
  }

  /**
   * One token in the cell at (x, y). `lift` raises it towards the viewer: it
   * grows, moves up and leaves its shadow behind.
   */
  _drawPiece(pid, x, y, lift) {
    const { ctx, cellSize: cs } = this;
    if (lift > 0.01) {
      ctx.save();
      const drop = cs * 0.07 * lift;
      ctx.fillStyle = `rgba(4, 18, 15, ${0.32 / (1 + lift * 0.4)})`;
      ctx.beginPath();
      ctx.ellipse(x + cs / 2 + drop, y + cs * 0.52 + drop * 2, cs * 0.44, cs * 0.43, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    const scale = 1 + 0.085 * lift;
    ctx.save();
    ctx.translate(x + cs / 2, y + cs / 2 - cs * 0.05 * lift);
    ctx.scale(scale, scale);
    ctx.drawImage(this._sprite(pid), -cs / 2, -cs / 2, cs, cs);
    ctx.restore();
  }

  /** A finished token -- art and name -- at the board's own resolution. */
  _sprite(pid) {
    const cached = this._sprites.get(pid);
    if (cached) return cached;
    const px = Math.max(1, Math.round(this.cellSize * (this._dpr ?? 1)));
    const animal = pieceAnimal(pid);
    const side = pieceSide(pid);
    const img = this.assets.pieces[`${animal}_${side}`];
    const sprite = img ? shrink(img, px, px) : plainToken(side, px);
    drawName(sprite.getContext('2d'), title(animal), px);
    this._sprites.set(pid, sprite);
    return sprite;
  }
}

/** The animal's name on the token's plaque: the Arena frame's caption, same face. */
function drawName(ctx, name, px) {
  ctx.font = `700 ${px * 0.172}px "Atkinson Hyperlegible", "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fff8e8';
  ctx.fillText(name, px / 2, px * 0.921);
}

/** What a token looks like if its picture failed to load. */
function plainToken(side, px) {
  const canvas = Object.assign(document.createElement('canvas'), { width: px, height: px });
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = side === 'red' ? '#d8372a' : '#2560c4';
  ctx.beginPath();
  ctx.arc(px / 2, px * 0.457, px * 0.41, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = side === 'red' ? '#a01f1b' : '#153f8f';
  ctx.fillRect(px * 0.06, px * 0.77, px * 0.88, px * 0.18);
  return canvas;
}
