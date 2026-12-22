// The small boards in "How to play": real positions, drawn by the game's own
// renderer, showing a window of the field.

import { COLS, ROWS } from './coords.js';
import { BoardRenderer } from './board-renderer.js';

const RED = { rat: 1, cat: 2, dog: 3, wolf: 4, leopard: 5, tiger: 6, lion: 7, elephant: 8 };
const BLUE = Object.fromEntries(Object.entries(RED).map(([k, v]) => [k, -v]));
const CELL = 80;

// view: [col, row, cols, rows]; pieces: [col, row, pid].
const DIAGRAMS = {
  den: { view: [2, 0, 3, 2], pieces: [[2, 0, RED.wolf], [2, 1, BLUE.dog]], selected: [2, 0], targets: [[3, 0]] },
  moves: { view: [2, 6, 3, 3], pieces: [[3, 6, RED.tiger], [4, 6, BLUE.dog]], selected: [3, 6], targets: [[2, 6], [4, 6], [3, 7]] },
  river: { view: [1, 3, 3, 2], pieces: [[1, 4, RED.rat], [2, 4, BLUE.rat], [3, 4, BLUE.cat]], selected: [1, 4], targets: [[1, 3], [2, 4]] },
  jump: { view: [0, 2, 4, 5], pieces: [[1, 2, RED.lion], [3, 4, BLUE.leopard]], selected: [1, 2], targets: [[1, 6], [0, 2], [2, 2]] },
  trap: { view: [2, 6, 3, 3], pieces: [[3, 7, BLUE.elephant], [2, 7, RED.cat]], selected: [2, 7], targets: [[3, 7], [2, 6], [2, 8]] },
  draw: { view: [3, 2, 3, 2], pieces: [[3, 2, RED.dog], [5, 2, BLUE.wolf]], last: [[4, 2], [5, 2]] },
};

function draw(canvas, spec, assets) {
  const [col, row, cols, rows] = spec.view;
  const board = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
  for (const [c, r, pid] of spec.pieces) board[r][c] = pid;
  const full = document.createElement('canvas');
  const renderer = new BoardRenderer(full, assets, { calm: true });
  renderer.resize(CELL);
  renderer.state = {
    board,
    lastMove: spec.last ? { fc: spec.last[0][0], fr: spec.last[0][1], tc: spec.last[1][0], tr: spec.last[1][1] } : null,
  };
  renderer.selected = spec.selected ?? null;
  renderer.targets = (spec.targets ?? []).map(([tc, tr]) => ({ tc, tr, captured: board[tr][tc] }));
  renderer.draw();
  const px = full.width / COLS;
  canvas.width = Math.round(cols * px);
  canvas.height = Math.round(rows * px);
  canvas.style.aspectRatio = `${cols} / ${rows}`;
  canvas.getContext('2d').drawImage(full, -col * px, -row * px);
}

/** Draw every `<canvas data-diagram>` under `root`. */
export function drawDiagrams(root, assets) {
  for (const canvas of root.querySelectorAll('canvas[data-diagram]')) {
    draw(canvas, DIAGRAMS[canvas.dataset.diagram], assets);
  }
}
