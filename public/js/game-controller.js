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

/**
 * The AI's thinking time per move (jungle_prompt.md, "AI thinking time"): one
 * second, measured from the moment this controller asks for the move, with the
 * worker messaging inside it. Hard spends all of it unless the move is forced
 * or a mate is proven; Easy and Medium are depth-limited and answer sooner.
 */
export const MOVE_TIME_LIMIT_MS = 1000;
/**
 * The part of that second the search leaves for the way back: its last clock
 * poll (every 1024 nodes), unwinding, building the reply, postMessage, and
 * this thread picking the reply up. That usually takes under 30 ms, but about
 * one move in 300 in Firefox meets a longer stall, on a quiet machine too. The
 * worst one measured ended 233 ms after the search's deadline, and reserves of
 * 100 and 150 ms were both missed. One second is a ceiling, so the reserve
 * covers that stall with room to spare.
 */
export const REPLY_RESERVE_MS = 300;
/**
 * A page or machine under strain delivers replies late, usually several in a
 * row. The reserve grows to twice the worst lateness among this many recent
 * replies, up to the limit, so the moves after a late one still make the
 * second.
 */
const LATENESS_MEMORY = 8;
const MAX_RESERVE_MS = 400;

export const REASON_TEXT = {
  den: 'reached the enemy den',
  elimination: 'captured every enemy piece',
  immobilization: 'left the opponent without a legal move',
  repetition: 'the same position occurred three times',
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
   * @param {Function} [deps.now] the wall clock in ms, shared with the worker
   *                              (Date.now), injectable for tests
   */
  constructor({ engine, view = {}, schedule = (fn, ms) => setTimeout(fn, ms), now = () => Date.now() }) {
    this.engine = engine;
    this.view = {
      onState: noop, onStatus: noop, onGameOver: noop, onFatal: noop,
      animationDone: () => Promise.resolve(),
      ...view,
    };
    this.schedule = schedule;
    this.now = now;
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
    // Milliseconds from each AI request to its reply arriving here, this game:
    // the evidence that every move reaches the UI within its second.
    this.aiLatencies = [];
    this._lateness = []; // ms past the deadline, last few replies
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
    this.aiLatencies = [];
    // No input while the new game is set up, and nothing left of the old one.
    this.busy = true;
    this.state = null;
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
    // The second starts now: a request queued behind a worker restart or
    // replay spends its own time, which the worker takes off the search.
    const requestedAt = this.now();
    const deadline = requestedAt + MOVE_TIME_LIMIT_MS - this._replyReserve();
    let res;
    try {
      res = this.nodeBudget
        ? await this.engine.aiMoveNodes(this.nodeBudget.nodes, this.nodeBudget.seed)
        : await this.engine.aiMove({ deadline });
    } catch (err) {
      if (gen === this.gen) this.aiThinking = false;
      if (err instanceof CancelledError || gen !== this.gen) return;
      this._fail(err, gen);
      return;
    }
    if (gen !== this.gen) return;
    // The move has reached the UI; what follows is presentation.
    const arrivedAt = this.now();
    this.aiLatencies.push(arrivedAt - requestedAt);
    // A move found early says nothing about how long a reply takes.
    if (arrivedAt > deadline && !this.nodeBudget) {
      this._lateness = [...this._lateness, arrivedAt - deadline].slice(-LATENESS_MEMORY);
    }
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

  /** What the next search leaves of its second for the way back. */
  _replyReserve() {
    return Math.min(MAX_RESERVE_MS, Math.max(REPLY_RESERVE_MS, 2 * Math.max(0, ...this._lateness)));
  }

  _fail(err, gen) {
    if (err instanceof CancelledError || gen !== this.gen) return;
    this.view.onFatal(err.message ?? String(err));
  }
}
