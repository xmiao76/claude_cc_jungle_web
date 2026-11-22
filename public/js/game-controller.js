// The game's state machine, with no DOM: the web equivalent of the desktop
// controller.py. main.js binds it to the page; tests/js/game-controller.test.mjs
// drives it with a fake engine.
//
// Invariants:
// * `gen` is the game generation. Every request remembers the generation it
//   was made in, and a reply from an older one (after New game, Menu or Undo)
//   is dropped unseen.
// * The AI's search cannot be interrupted inside the worker, so cancelling one
//   (undo or a new game while the AI thinks) restarts the worker and restores
//   the game into it with newGame + replay. Nothing waits for a stale search.
// * Red is the bottom side; `firstSide` decides only who moves first. In Human
//   vs AI the human plays `humanSide`; the AI plays the other side.

import { CancelledError } from './worker-client.js';
import { colRowOf, otherSide, sideName } from './coords.js';

export const AVA_DELAY_MS = { slow: 900, normal: 400, fast: 40 };

export const REASON_TEXT = {
  den: 'reached the enemy den',
  elimination: 'captured every enemy piece',
  immobilization: 'left the opponent without a legal move',
  'no-capture': '100 plies without a capture',
};

/** Title and subtitle for a finished game. Pure, for the overlay and tests. */
export function describeResult(state, mode, humanSide) {
  const w = state.winner;
  if (!w) return null;
  if (w.side === null) {
    return { title: 'Draw', sub: REASON_TEXT[w.reason] ?? w.reason };
  }
  const how = `${sideName(w.side)} ${REASON_TEXT[w.reason] ?? `won (${w.reason})`}`;
  if (mode === 'hva') {
    return { title: w.side === humanSide ? 'You win!' : 'The AI wins', sub: how };
  }
  return { title: `${sideName(w.side)} wins`, sub: how };
}

const noop = () => {};

export class GameController {
  /**
   * @param {object} deps
   * @param {object} deps.engine  EngineClient-like (newGame, applyMove, aiMove,
   *                              aiMoveNodes, undo, replay, restart)
   * @param {object} [deps.view]  { onState(state, animation), onStatus(),
   *                              onGameOver(summary), onFatal(message),
   *                              animationDone(): Promise }
   * @param {Function} [deps.schedule] setTimeout-like, injectable for tests
   */
  constructor({ engine, view = {}, schedule = (fn, ms) => setTimeout(fn, ms) }) {
    this.engine = engine;
    this.view = {
      onState: noop, onStatus: noop, onGameOver: noop, onFatal: noop,
      animationDone: () => Promise.resolve(),
      ...view,
    };
    this.schedule = schedule;
    this.settings = {
      mode: 'hva',          // hva | ava
      difficulty: 1,        // 0 easy, 1 medium, 2 hard
      firstSide: 'red',     // who moves first
      humanSide: 'red',     // the human's side in Human vs AI
      avaSpeed: 'normal',   // slow | normal | fast
    };
    // Test hook: play the AI by node budget and seed (deterministic and fast)
    // instead of on the clock. `{ nodes, seed }` or null.
    this.nodeBudget = null;
    this.state = null;
    this.aiThinking = false;
    this.paused = false;
    this.lastSearch = null;
    this.gen = 0;
    this.busy = false;
  }

  // -- queries ----------------------------------------------------------

  get aiSide() {
    return otherSide(this.settings.humanSide);
  }

  isAiTurn(state = this.state) {
    if (!state || state.terminal) return false;
    return this.settings.mode === 'ava' || state.turn !== this.settings.humanSide;
  }

  get humanToMove() {
    const s = this.state;
    return this.settings.mode === 'hva' && !!s && !s.terminal && !this.aiThinking
      && !this.busy && s.turn === this.settings.humanSide;
  }

  /**
   * Human vs AI only. Undo returns to the human's previous turn: from the
   * human's turn it takes back the AI's reply and the human's move; while the
   * AI is thinking it cancels the search and takes back the human's move;
   * after the game ends it steps back into the game. AI vs AI has no undo.
   */
  get canUndo() {
    const s = this.state;
    if (this.settings.mode !== 'hva' || !s || this.busy) return false;
    if (this.aiThinking) return s.plyCount >= 1;
    if (s.terminal) return s.plyCount >= 1;
    return s.turn === this.settings.humanSide && s.plyCount >= 2;
  }

  // -- lifecycle --------------------------------------------------------

  configure(partial) {
    Object.assign(this.settings, partial);
  }

  async startGame(partial = {}) {
    this.configure(partial);
    const gen = ++this.gen;
    this.paused = false;
    this.lastSearch = null;
    // No input on the previous game's board while the new one is set up.
    this.busy = true;
    this.view.onStatus();
    try {
      await this._cancelSearch();
      if (gen !== this.gen) return;
      const res = await this.engine.newGame(this.settings.difficulty, this.settings.firstSide);
      if (gen !== this.gen) return;
      this.busy = false;
      this._setState(res.state, null);
      this._continue(gen);
    } catch (err) {
      if (gen === this.gen) this.busy = false;
      this._fail(err, gen);
    }
  }

  /** Leave the game: drop pending replies and stop any search. */
  leave() {
    const gen = ++this.gen;
    this.paused = false;
    this.busy = false;
    this._cancelSearch().catch((err) => this._fail(err, gen));
  }

  togglePause() {
    if (this.settings.mode !== 'ava') return;
    this.paused = !this.paused;
    if (!this.paused && !this.aiThinking) this._continue(this.gen);
    this.view.onStatus();
  }

  // -- moves ----------------------------------------------------------------

  async humanMove(move) {
    if (!this.humanToMove) return false;
    const legal = this.state.legalMoves.some((m) => m.fc === move.fc && m.fr === move.fr
      && m.tc === move.tc && m.tr === move.tr);
    if (!legal) return false;
    const gen = this.gen;
    this.busy = true;
    try {
      const res = await this.engine.applyMove(move.fc, move.fr, move.tc, move.tr);
      if (gen !== this.gen) return false;
      this.busy = false;
      this._setState(res.state, { move: res.move, moverPid: res.moverPid });
      this._continue(gen);
      return true;
    } catch (err) {
      this._fail(err, gen);
      return false;
    } finally {
      // A newer generation (new game, menu, undo) owns `busy` from then on.
      if (gen === this.gen) this.busy = false;
    }
  }

  async undo() {
    if (!this.canUndo) return false;
    const gen = ++this.gen; // any AI reply in flight is now stale
    const { difficulty, firstSide, humanSide } = this.settings;
    const moves = this.state.moves;
    this.busy = true;
    try {
      if (this.aiThinking) {
        await this._cancelSearch();
        await this.engine.newGame(difficulty, firstSide);
        await this.engine.replay(moves.map(([s, d]) => [...colRowOf(s), ...colRowOf(d)]));
      }
      const res = await this.engine.undo(humanSide);
      if (gen !== this.gen) return false;
      this.busy = false;
      this._setState(res.state, null);
      this._continue(gen);
      return true;
    } catch (err) {
      this._fail(err, gen);
      return false;
    } finally {
      if (gen === this.gen) this.busy = false;
    }
  }

  // -- internals --------------------------------------------------------------

  /**
   * Make sure the worker is idle: stop a search in progress (or any other call
   * still pending) by restarting it, and wait for a restart already under way.
   * EngineClient deduplicates overlapping restarts.
   */
  async _cancelSearch() {
    const busy = this.aiThinking || this.engine.pendingCount > 0 || this.engine.restarting;
    if (!busy) return;
    this.aiThinking = false;
    await this.engine.restart();
  }

  _setState(state, animation) {
    this.state = state;
    this.view.onState(state, animation);
    this.view.onStatus();
    if (state.terminal) {
      this.view.onGameOver(describeResult(state, this.settings.mode, this.settings.humanSide));
    }
  }

  /** After any state change: ask the AI for a move if it is its turn. */
  _continue(gen) {
    if (gen !== this.gen || !this.isAiTurn()) return;
    if (this.settings.mode === 'ava' && this.paused) return;
    this._requestAi(gen);
  }

  async _requestAi(gen) {
    if (this.aiThinking) return;
    this.aiThinking = true;
    this.view.onStatus();
    let res;
    try {
      res = this.nodeBudget
        ? await this.engine.aiMoveNodes(this.nodeBudget.nodes, this.nodeBudget.seed)
        : await this.engine.aiMove();
    } catch (err) {
      if (gen === this.gen) this.aiThinking = false;
      if (err instanceof CancelledError || gen !== this.gen) return;
      this._fail(err, gen);
      return;
    }
    if (gen !== this.gen) return;
    // Let the previous move's animation finish before this one starts.
    await this.view.animationDone();
    if (gen !== this.gen) return;
    this.aiThinking = false;
    this.lastSearch = res.search ?? null;
    this._setState(res.state, { move: res.move, moverPid: res.moverPid });
    if (this.settings.mode === 'ava') {
      this.schedule(() => this._continue(gen), AVA_DELAY_MS[this.settings.avaSpeed] ?? AVA_DELAY_MS.normal);
    } else {
      this._continue(gen);
    }
  }

  _fail(err, gen) {
    if (err instanceof CancelledError || gen !== this.gen) return;
    this.view.onFatal(err.message ?? String(err));
  }
}
