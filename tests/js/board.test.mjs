// The board's renderer and its input, on a canvas that only takes notes.

import test from 'node:test';
import assert from 'node:assert/strict';

/** A 2d context that accepts anything and records drawImage calls. */
function fakeContext(log) {
  return new Proxy({}, {
    get: (own, key) => {
      if (key in own) return own[key];
      if (key === 'drawImage') return (...args) => { log.push(args); };
      return () => undefined;
    },
    set: (own, key, value) => { own[key] = value; return true; },
  });
}

function fakeCanvas() {
  const log = [];
  const ctx = fakeContext(log);
  const listeners = {};
  return {
    width: 0, height: 0, style: {}, log, listeners,
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
}

globalThis.window = { devicePixelRatio: 1 };
globalThis.document = { createElement: () => fakeCanvas() };

const { BoardRenderer } = await import('../../public/js/board-renderer.js');
const { BoardInput } = await import('../../public/js/board-input.js');

const CELL = 60;

/** Red's lion on A9 and a blue rat on A8; Red may step up onto it or right. */
function position() {
  const board = Array.from({ length: 9 }, () => Array(7).fill(0));
  board[8][0] = 7;
  board[7][0] = -1;
  return {
    board,
    lastMove: null,
    legalMoves: [
      { fc: 0, fr: 8, tc: 0, tr: 7, captured: -1 },
      { fc: 0, fr: 8, tc: 1, tr: 8, captured: 0 },
    ],
  };
}

function setup({ flipped = false, humanToMove = true, calm = false } = {}) {
  const canvas = fakeCanvas();
  const renderer = new BoardRenderer(canvas, { board: {}, pieces: {} }, { calm });
  renderer.resize(CELL);
  renderer.flipped = flipped;
  renderer.state = position();
  const played = [];
  const said = [];
  const controller = {
    humanToMove, state: renderer.state, settings: { humanSide: 'red' }, humanMove: (m) => played.push(m),
  };
  const input = new BoardInput(canvas, {
    renderer, controller, isOpen: () => true, announce: (t) => said.push(t), changed: () => {},
  });
  const click = (col, row) => canvas.listeners.click({ clientX: (col + 0.5) * CELL, clientY: (row + 0.5) * CELL });
  const key = (name) => canvas.listeners.keydown({ key: name, preventDefault: () => {} });
  return { canvas, renderer, input, played, said, click, key };
}

test('clicking a piece marks its moves, and clicking a mark plays it', () => {
  const { renderer, played, said, click } = setup();
  click(0, 8);
  assert.deepEqual(renderer.selected, [0, 8]);
  assert.equal(renderer.targets.length, 2);
  assert.deepEqual(said, ['2 moves marked']);
  click(1, 8);
  assert.deepEqual(played, [{ fc: 0, fr: 8, tc: 1, tr: 8, captured: 0 }]);
  assert.equal(renderer.selected, null);
  assert.deepEqual(renderer.targets, []);
});

test('clicking anything else clears the selection and plays nothing', () => {
  const { renderer, played, click } = setup();
  click(0, 8);
  click(5, 5);
  assert.equal(renderer.selected, null);
  click(0, 7); // the enemy rat, with nothing selected
  assert.equal(renderer.selected, null);
  assert.deepEqual(played, []);
});

test('clicks map through a flipped board', () => {
  const { renderer, played, click } = setup({ flipped: true });
  click(6, 0); // A9 as Blue sees it
  assert.deepEqual(renderer.selected, [0, 8]);
  click(6, 1);
  assert.equal(played[0].captured, -1);
});

test('nothing can be picked up out of turn', () => {
  const { renderer, click } = setup({ humanToMove: false });
  click(0, 8);
  assert.equal(renderer.selected, null);
});

test('the keyboard plays a move and describes what it passes', () => {
  const { renderer, played, said, key } = setup();
  key('Enter'); // shows the marker first
  assert.deepEqual(renderer.cursor, [3, 6]);
  for (const k of ['ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowLeft', 'ArrowDown', 'ArrowDown']) key(k);
  assert.deepEqual(renderer.cursor, [0, 8], 'the marker stops at the edge');
  assert.equal(said.at(-1), 'A9, red lion');
  key('Enter');
  key('ArrowUp');
  assert.equal(said.at(-1), 'A8, blue rat, can move here');
  key(' ');
  assert.equal(played.length, 1);
});

test('arrow keys follow the view when the board is flipped', () => {
  const { renderer, key } = setup({ flipped: true });
  key('Enter');
  key('ArrowUp');
  assert.deepEqual(renderer.cursor, [3, 7]);
});

test('a move animates for its time and then the board is still', () => {
  const { renderer } = setup();
  renderer.animateMove(7, { fc: 0, fr: 8, tc: 0, tr: 5, captured: 0 }, 1000);
  assert.equal(renderer.hasActiveAnimation(1100), true);
  assert.equal(renderer.hasActiveAnimation(1500), false);
  renderer.draw(1100);
  renderer.draw(5000);
  assert.equal(renderer.hasActiveAnimation(5000), false);
  renderer.animateMove(7, { fc: 0, fr: 8, tc: 0, tr: 7, captured: -1 }, 6000);
  renderer.clearAnimations();
  assert.equal(renderer.hasActiveAnimation(6001), false);
});

test('with reduced motion nothing moves on its own', () => {
  const { renderer } = setup({ calm: true });
  renderer.draw(0);
  assert.equal(renderer.needsFrame(60_000), false);
  renderer.animateMove(7, { fc: 0, fr: 8, tc: 0, tr: 7, captured: -1 }, 1000);
  assert.equal(renderer.hasActiveAnimation(1100), false, 'a move is a quick cut');
});

test('a board whose pictures failed to load still draws every piece', () => {
  const { canvas, renderer } = setup();
  renderer.draw(0);
  // The ground, then one sprite for each of the two pieces.
  assert.equal(canvas.log.length, 3);
});
