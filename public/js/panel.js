// What stands beside the board: the two players with their eight animals, the
// status line, the move list and the count towards the no-capture draw.

import { ANIMALS, SIDES, sideName } from './coords.js';
import { headUrl } from './assets.js';
import { describeResult } from './game-controller.js';

const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const NO_CAPTURE_LIMIT = 100;
const NEAR_LIMIT = 80;

const $ = (id) => document.getElementById(id);
const title = (s) => s[0].toUpperCase() + s.slice(1);

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const head = (animal, alt = '') => el('img', { src: headUrl(animal), alt, width: 224, height: 224, draggable: false });

/** Who plays `side`, in words. */
function playerName(side, { mode, humanSide, difficulty }) {
  return mode === 'hva' && side === humanSide ? 'You' : `AI, ${DIFFICULTIES[difficulty].toLowerCase()}`;
}

/** `"12. R Lion A1->A2 xDog"` in parts, or null for a line in another form. */
export function parseHistoryLine(line) {
  const m = /^(\d+)\. ([RB]) (\w+) (\w\d)->(\w\d)(?: x(\w+))?$/.exec(line);
  if (!m) return null;
  const [, number, tag, animal, from, to, captured = null] = m;
  return { number, side: tag === 'R' ? 'red' : 'blue', animal, from, to, captured };
}

/** The last move in words, for a screen reader. */
export function describeLastMove(lines) {
  const move = parseHistoryLine(lines.at(-1) ?? '');
  if (!move) return '';
  const taken = move.captured ? `, captures the ${move.captured.toLowerCase()}` : '';
  return `${sideName(move.side)} ${move.animal.toLowerCase()} ${move.from} to ${move.to}${taken}`;
}

/** The status line for the current state. */
export function statusText({ state, settings, paused, aiThinking, aiSide }) {
  if (!state) return 'Starting…';
  if (state.terminal) return describeResult(state, settings.mode, settings.humanSide)?.title ?? 'Game over';
  const turn = sideName(state.turn);
  if (settings.mode === 'ava') return paused ? `Paused, ${turn} to move` : `${turn} is thinking…`;
  if (aiThinking) return `The AI (${sideName(aiSide)}) is thinking…`;
  return state.turn === settings.humanSide ? `Your turn (${turn})` : `${turn} to move`;
}

/** The leaf beside "thinking" turns like a stop-motion cut-out: this many
    steps to half a turn, after which it looks the same again. */
const LEAF_STEPS = 6;
const LEAF_STEP_MS = 140;

export class Panel {
  constructor() {
    this.cards = Object.fromEntries(SIDES.map((side) => [side, this._card(side)]));
    this._shown = 0;
    this.arrange(false);
  }

  _card(side) {
    const animals = Object.fromEntries([...ANIMALS].reverse().map((a) => [a, el('li', {}, head(a, title(a)))]));
    const who = el('span', { className: 'who' });
    const root = el('div', {}, el('header', {}, el('h2', { textContent: sideName(side) }), who), el('ul', {}, ...Object.values(animals)));
    return { root, who, animals };
  }

  /** Put each side's card next to its end of the board. */
  arrange(flipped) {
    const [top, bottom] = flipped ? ['red', 'blue'] : ['blue', 'red'];
    for (const [slot, side] of [['roster-top', top], ['roster-bottom', bottom]]) {
      $(slot).className = `roster ${side}`;
      $(slot).replaceChildren(this.cards[side].root);
    }
    this._coordinates(flipped);
    this._markTurn();
  }

  _coordinates(flipped) {
    const turn = (list) => (flipped ? [...list].reverse() : list);
    const files = turn([...'ABCDEFG']);
    const ranks = turn([...'123456789']);
    for (const id of ['files-top', 'files-bottom']) $(id).replaceChildren(...files.map((t) => el('span', { textContent: t })));
    for (const id of ['ranks-left', 'ranks-right']) $(id).replaceChildren(...ranks.map((t) => el('span', { textContent: t })));
  }

  _markTurn() {
    for (const side of SIDES) this.cards[side].root.parentElement?.classList.toggle('to-move', this.turn === side);
  }

  /** Empty the move list and stand every animal up again, for a new game. */
  clear() {
    this._history([]);
    this._quiet(0);
    for (const side of SIDES) for (const li of Object.values(this.cards[side].animals)) li.classList.remove('lost');
  }

  /** Called every frame. Turned from here rather than by a CSS animation, which
      makes some browsers recompose the whole page for one small leaf. */
  turnLeaf(now) {
    const spinner = $('status-spinner');
    const step = Math.floor(now / LEAF_STEP_MS) % LEAF_STEPS;
    if (spinner.hidden || step === this._leafStep) return;
    this._leafStep = step;
    spinner.style.transform = `rotate(${(step * 180) / LEAF_STEPS}deg)`;
  }

  update(controller) {
    const { state, settings, paused, aiThinking, canUndo, lastSearch } = controller;
    $('status-text').textContent = statusText(controller);
    if (!state) return;
    const watching = settings.mode === 'ava' && !paused && !state.terminal;
    $('status-spinner').hidden = !(aiThinking || watching);
    $('btn-undo').disabled = !canUndo;
    $('btn-pause').disabled = $('btn-speed').disabled = state.terminal;
    $('pause-label').textContent = paused ? 'Resume' : 'Pause';
    $('pause-icon').setAttribute('href', paused ? '#i-play' : '#i-pause');
    $('speed-label').textContent = `Speed: ${settings.avaSpeed}`;
    $('game-sub').textContent = state.terminal
      ? describeResult(state, settings.mode, settings.humanSide)?.sub ?? ''
      : describeSearch(settings, lastSearch);
    this.turn = state.terminal ? null : state.turn;
    this._markTurn();
    this._players(state, settings);
    this._quiet(state.noCapturePlies);
    this._history(state.history);
  }

  _players(state, settings) {
    const alive = new Set(state.board.flat().filter(Boolean));
    for (const side of SIDES) {
      const { who, animals } = this.cards[side];
      who.textContent = playerName(side, settings);
      ANIMALS.forEach((animal, i) => {
        const lost = !alive.has(side === 'red' ? i + 1 : -(i + 1));
        animals[animal].classList.toggle('lost', lost);
        animals[animal].firstChild.alt = lost ? `${title(animal)}, captured` : title(animal);
      });
    }
  }

  _quiet(plies) {
    $('quiet-count').textContent = String(plies);
    $('quiet-bar').style.width = `${Math.min(100, (100 * plies) / NO_CAPTURE_LIMIT)}%`;
    $('quiet').classList.toggle('near', plies >= NEAR_LIMIT);
  }

  _history(lines) {
    const list = $('history-list');
    // Moves only ever append, except after an undo or a new game.
    if (lines.length < this._shown) { list.replaceChildren(); this._shown = 0; }
    for (const line of lines.slice(this._shown)) list.append(historyItem(line));
    this._shown = lines.length;
    list.scrollTop = list.scrollHeight;
  }
}

function describeSearch(settings, search) {
  const base = settings.mode === 'ava'
    ? `AI vs AI, ${DIFFICULTIES[settings.difficulty].toLowerCase()}`
    : `You play ${sideName(settings.humanSide)}, ${DIFFICULTIES[settings.difficulty].toLowerCase()}`;
  return search?.depth ? `${base}. The AI looked ${search.depth} half-moves ahead.` : base;
}

function historyItem(line) {
  const move = parseHistoryLine(line);
  if (!move) return el('li', { textContent: line });
  const { number, side, animal, from, to, captured } = move;
  const item = el('li', { className: side }, el('span', { className: 'no', textContent: `${number}.` }), head(animal.toLowerCase()),
    el('span', { textContent: `${animal} ${from}–${to}` }));
  if (captured) item.append(el('span', { className: 'took', title: `captures the ${captured.toLowerCase()}` }, '×', head(captured.toLowerCase(), captured)));
  return item;
}

/** The rank ladder of "How to play", strongest first. */
export function buildLadder(list) {
  list.replaceChildren(...[...ANIMALS].reverse().map((a) => el('li', {}, el('span', { className: 'rank', textContent: String(ANIMALS.indexOf(a) + 1) }), head(a), title(a))));
}

/** The menu's row of animals, weakest first. */
export function buildParade(list) {
  list.replaceChildren(...ANIMALS.map((a, i) => {
    const item = el('li', {}, head(a), el('span', { textContent: title(a) }));
    item.style.setProperty('--i', String(i));
    return item;
  }));
}

/** The animals above the result: the winner's survivors, or two who drew. */
export function buildResultHeads(box, state) {
  const winner = state.winner?.side ?? null;
  const strongest = (side) => ANIMALS.filter((_, i) => state.board.flat().includes(side === 'red' ? i + 1 : -(i + 1))).reverse();
  const heads = winner ? strongest(winner).slice(0, 3) : [strongest('red')[0], strongest('blue')[0]].filter(Boolean);
  // The strongest stands in the middle.
  const row = heads.length === 3 ? [heads[1], heads[0], heads[2]] : heads;
  box.classList.toggle('drawn', !winner);
  box.replaceChildren(...row.map((a, i) => {
    const img = head(a);
    img.style.setProperty('--i', String(i));
    return img;
  }));
}

/** Leaves (or the winner's paper) falling over the result. */
export function dropConfetti(box, winner) {
  const colours = {
    red: ['#d8372a', '#ffcf6b', '#ff8f5a', '#fff4dc'],
    blue: ['#2560c4', '#4f8fe6', '#ffcf6b', '#fff4dc'],
  }[winner] ?? ['#2f8a52', '#58a950', '#9cc653'];
  const between = (lo, hi) => lo + Math.random() * (hi - lo);
  box.replaceChildren(...Array.from({ length: winner ? 70 : 34 }, () => {
    const leaf = document.createElement('i');
    const set = (name, value) => leaf.style.setProperty(name, value);
    set('--x', `${between(-4, 100).toFixed(1)}vw`);
    set('--s', `${between(9, 20).toFixed(0)}px`);
    set('--c', colours[Math.floor(Math.random() * colours.length)]);
    set('--t', `${between(3.2, 6.4).toFixed(2)}s`);
    set('--d', `${between(0, 2.2).toFixed(2)}s`);
    set('--w', `${between(-12, 12).toFixed(1)}vw`);
    set('--r', `${between(-900, 900).toFixed(0)}deg`);
    return leaf;
  }));
}
