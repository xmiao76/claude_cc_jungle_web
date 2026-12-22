// The words beside the board: the status line and the move list (node --test).

import test from 'node:test';
import assert from 'node:assert/strict';
import { describeLastMove, parseHistoryLine, statusText } from '../../public/js/panel.js';

const playing = { terminal: false, turn: 'red' };
const base = {
  state: playing, settings: { mode: 'hva', humanSide: 'red' }, paused: false, aiThinking: false, aiSide: 'blue',
};

test('a history line splits into its parts', () => {
  assert.deepEqual(parseHistoryLine('12. R Lion A1->A2 xDog'), {
    number: '12', side: 'red', animal: 'Lion', from: 'A1', to: 'A2', captured: 'Dog',
  });
  assert.deepEqual(parseHistoryLine('3. B Rat G3->G4'), {
    number: '3', side: 'blue', animal: 'Rat', from: 'G3', to: 'G4', captured: null,
  });
});

test('a line in another form is left alone, not misread', () => {
  for (const line of ['', 'Lion A1->A2', '1. X Lion A1->A2', '1. R Lion A1-A2']) {
    assert.equal(parseHistoryLine(line), null, line);
  }
});

test('the status says whose turn it is and who is thinking', () => {
  assert.equal(statusText({ ...base, state: null }), 'Starting…');
  assert.equal(statusText(base), 'Your turn (Red)');
  assert.equal(statusText({ ...base, aiThinking: true }), 'The AI (Blue) is thinking…');
  assert.equal(statusText({ ...base, state: { ...playing, turn: 'blue' } }), 'Blue to move');
  assert.equal(statusText({ ...base, state: { ...playing, terminal: true } }), 'Game over');
});

test('watching two AIs, the status follows the side to move and the pause', () => {
  const watching = { ...base, settings: { mode: 'ava' } };
  assert.equal(statusText(watching), 'Red is thinking…');
  assert.equal(statusText({ ...watching, paused: true }), 'Paused, Red to move');
});

test('a finished game says who won for as long as its board is on show', () => {
  const over = (winner, settings = base.settings) => statusText({ ...base, settings, state: { terminal: true, winner } });
  assert.equal(over({ side: 'red', reason: 'den' }), 'You win!');
  assert.equal(over({ side: 'blue', reason: 'den' }), 'The AI wins');
  assert.equal(over({ side: null, reason: 'repetition' }), 'Draw');
  assert.equal(over({ side: 'blue', reason: 'den' }, { mode: 'ava' }), 'Blue wins');
});

test('the last move is put in words for a screen reader', () => {
  assert.equal(describeLastMove(['1. R Rat A1->A2', '2. B Lion C3->C4 xWolf']), 'Blue lion C3 to C4, captures the wolf');
  assert.equal(describeLastMove(['3. R Rat A1->A2']), 'Red rat A1 to A2');
  assert.equal(describeLastMove([]), '');
});
