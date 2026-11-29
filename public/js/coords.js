// Pure board/pixel coordinate mapping and piece helpers.
//
// Flipping is visual-only: the engine always sees the unflipped board (Red at
// the bottom, rows 6-8; Blue at the top, rows 0-2). Squares in Arena notation
// are `row * 7 + col`; flipping draws square `i` at display cell `62 - i`.

export const COLS = 7;
export const ROWS = 9;
export const SIDES = ['red', 'blue'];

// Engine square -> the square where it is DRAWN (identity unless flipped).
export function displaySquare(col, row, flipped) {
  return flipped ? [COLS - 1 - col, ROWS - 1 - row] : [col, row];
}

// Engine square -> top-left pixel of its cell on the canvas.
export function boardToPixel(col, row, cellSize, flipped) {
  const [dc, dr] = displaySquare(col, row, flipped);
  return [dc * cellSize, dr * cellSize];
}

// Canvas pixel -> engine (col, row), or null if outside the board.
export function pixelToBoard(px, py, cellSize, flipped) {
  const col = Math.floor(px / cellSize);
  const row = Math.floor(py / cellSize);
  if (col < 0 || col >= COLS || row < 0 || row >= ROWS) return null;
  return flipped ? [COLS - 1 - col, ROWS - 1 - row] : [col, row];
}

/** Arena square number of (col, row). */
export function squareOf(col, row) {
  return row * COLS + col;
}

/** (col, row) of an Arena square number. */
export function colRowOf(square) {
  return [square % COLS, Math.floor(square / COLS)];
}

export const otherSide = (side) => (side === 'red' ? 'blue' : 'red');
export const sideName = (side) => (side === 'red' ? 'Red' : 'Blue');

// Piece ids: positive = red, negative = blue, |pid| = rank (1 rat .. 8 elephant).
export const ANIMALS = ['rat', 'cat', 'dog', 'wolf', 'leopard', 'tiger', 'lion', 'elephant'];

export function pieceAnimal(pid) {
  return ANIMALS[Math.abs(pid) - 1];
}

export function pieceSide(pid) {
  return pid > 0 ? 'red' : 'blue';
}
