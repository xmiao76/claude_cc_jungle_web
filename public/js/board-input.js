// Playing on the board: click a piece and then a marked square, or do the same
// with the arrow keys and Enter.

import { COLS, ROWS, pieceSide, pixelToBoard } from './coords.js';

const ARROWS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

export class BoardInput {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} deps
   * @param {BoardRenderer} deps.renderer
   * @param {GameController} deps.controller
   * @param {() => boolean} deps.isOpen  whether the board takes input now
   * @param {(text: string) => void} deps.announce  for screen readers
   * @param {() => void} deps.changed  the marks on the board need redrawing
   */
  constructor(canvas, { renderer, controller, isOpen, announce, changed }) {
    Object.assign(this, { canvas, renderer, controller, isOpen, announce, changed });
    canvas.addEventListener('click', (ev) => {
      this.renderer.cursor = null;
      this.choose(this._squareAt(ev));
    });
    canvas.addEventListener('pointermove', (ev) => this._hover(this._squareAt(ev)));
    canvas.addEventListener('pointerleave', () => this._hover(null));
    canvas.addEventListener('keydown', (ev) => this._key(ev));
    canvas.addEventListener('blur', () => { this.renderer.cursor = null; this.changed(); });
  }

  get ready() {
    return this.isOpen() && this.controller.humanToMove;
  }

  _squareAt(ev) {
    const rect = this.canvas.getBoundingClientRect();
    return pixelToBoard(ev.clientX - rect.left, ev.clientY - rect.top, this.renderer.cellSize, this.renderer.flipped);
  }

  _movesFrom([col, row]) {
    return this.controller.state.legalMoves.filter((m) => m.fc === col && m.fr === row);
  }

  _targetAt([col, row]) {
    return this.renderer.targets.find((m) => m.tc === col && m.tr === row);
  }

  _hover(square) {
    const canPick = this.ready && !!square && this._movesFrom(square).length > 0;
    const canGo = this.ready && !!square && !!this._targetAt(square);
    this.renderer.hover = canPick ? square : null;
    this.canvas.style.cursor = canPick || canGo ? 'pointer' : 'default';
    this.changed();
  }

  /** Select a piece, move the selected one, or clear the selection. */
  choose(square) {
    if (!this.ready) return;
    if (!square) { this.select(null); return; }
    const move = this._targetAt(square);
    if (move) {
      this.select(null);
      this.controller.humanMove(move);
      return;
    }
    const pid = this.controller.state.board[square[1]][square[0]];
    const own = pid !== 0 && pieceSide(pid) === this.controller.settings.humanSide;
    const moves = own ? this._movesFrom(square) : [];
    this.select(moves.length ? square : null, moves);
  }

  select(square, moves = []) {
    this.renderer.selected = square;
    this.renderer.targets = square ? moves : [];
    this.changed();
    if (square) this.announce(`${moves.length} ${moves.length === 1 ? 'move' : 'moves'} marked`);
  }

  _key(ev) {
    const step = ARROWS[ev.key];
    if (!step && ev.key !== 'Enter' && ev.key !== ' ') return;
    ev.preventDefault();
    const { renderer } = this;
    this.changed();
    if (!renderer.cursor) {
      renderer.cursor = renderer.selected ?? (this.controller.settings.humanSide === 'red' ? [3, 6] : [3, 2]);
      this.announce(this._describe(renderer.cursor));
      return;
    }
    if (step) {
      const turn = renderer.flipped ? -1 : 1;
      const [c, r] = renderer.cursor;
      renderer.cursor = [
        Math.min(COLS - 1, Math.max(0, c + step[0] * turn)),
        Math.min(ROWS - 1, Math.max(0, r + step[1] * turn)),
      ];
      this.announce(this._describe(renderer.cursor));
      return;
    }
    this.choose(renderer.cursor);
  }

  _describe([col, row]) {
    const name = `${'ABCDEFG'[col]}${row + 1}`;
    const pid = this.controller.state?.board[row][col] ?? 0;
    const animals = ['rat', 'cat', 'dog', 'wolf', 'leopard', 'tiger', 'lion', 'elephant'];
    const what = pid ? `${pieceSide(pid)} ${animals[Math.abs(pid) - 1]}` : 'empty';
    return `${name}, ${what}${this._targetAt([col, row]) ? ', can move here' : ''}`;
  }
}
