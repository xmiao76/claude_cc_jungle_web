// The conformance host's referee: the desktop-jungle-v2 rules, written in
// JavaScript straight from jungle_prompt.md.
//
// Deliberately independent of the Rust engine. The entrant under test brings
// its own rules; this module owns the official position the way the Arena's
// referee does, so agreeing with it is evidence, not an echo. It is checked
// against the brief's conformance cases, all 10,000 golden-corpus positions,
// and the Rust engine's own walks (tests/js/referee.test.mjs).
//
// Snapshots use the jco shapes of the WIT `snapshot` record: camelCase fields,
// enums as strings, `option<T>` as `T | undefined`. An empty cell may also
// arrive as `null` (a snapshot that went through JSON); both mean empty.

export const RULES_ID = 'desktop-jungle-v2';
export const RULES_DIGEST = 'a457bbc009e975a9eafe5ff1f8fa40ca2548f2a689b121c8c4ed99dd0f3fdc57';

export const COLS = 7;
export const ROWS = 9;
export const CELLS = COLS * ROWS;
export const ANIMALS = ['rat', 'cat', 'dog', 'wolf', 'leopard', 'tiger', 'lion', 'elephant'];
export const RANK = Object.fromEntries(ANIMALS.map((a, i) => [a, i + 1]));
export const NO_CAPTURE_PLIES = 100;
/** The occurrence of one position that draws the game. */
export const REPETITION_OCCURRENCES = 3;

const WATER = new Set([22, 23, 25, 26, 29, 30, 32, 33, 36, 37, 39, 40]);
const DEN = { red: 59, blue: 3 };
const TRAPS = { red: new Set([52, 58, 60]), blue: new Set([2, 4, 10]) };
// Opening squares in ascending-rank order (rat .. elephant).
const OPENING = {
  red: [48, 50, 54, 44, 46, 56, 62, 42],
  blue: [14, 12, 8, 18, 16, 6, 0, 20],
};
const JUMP_WATER = { lion: [2, 3], tiger: [2] };

export const REASONS = Object.freeze({
  den: 'den',
  elimination: 'elimination',
  immobilization: 'immobilization',
  repetition: 'repetition',
  noCapture: 'no-capture',
  timeout: 'timeout',
  trap: 'trap',
  invalidMove: 'invalid-move',
});

/** The reasons a game can end on the board, in the brief's terminal order. */
export const BOARD_REASONS = Object.freeze([
  REASONS.den, REASONS.elimination, REASONS.immobilization, REASONS.repetition, REASONS.noCapture,
]);

export const other = (side) => (side === 'red' ? 'blue' : 'red');
export const isWater = (sq) => WATER.has(sq);
export const denOf = (side) => DEN[side];

export function terrain(sq) {
  if (sq === DEN.red) return { kind: 'den', owner: 'red' };
  if (sq === DEN.blue) return { kind: 'den', owner: 'blue' };
  if (TRAPS.red.has(sq)) return { kind: 'trap', owner: 'red' };
  if (TRAPS.blue.has(sq)) return { kind: 'trap', owner: 'blue' };
  return { kind: WATER.has(sq) ? 'water' : 'land' };
}

/** Rank as the rules use it: 0 on a trap the *opponent* owns. */
function effectiveRank(piece, sq) {
  return TRAPS[other(piece.owner)].has(sq) ? 0 : RANK[piece.kind];
}

/** Capture legality, comparing pre-move ranks at the source and destination. */
export function canCapture(attacker, src, defender, dst) {
  if (attacker.owner === defender.owner) return false;
  // Captures never cross the water boundary, in either direction.
  if (WATER.has(src) !== WATER.has(dst)) return false;
  const def = effectiveRank(defender, dst);
  if (def === 0) return true; // a trapped defender falls to anything
  const atk = effectiveRank(attacker, src);
  if (atk === 0) return false; // a trapped attacker takes nothing untrapped
  if (attacker.kind === 'rat' && defender.kind === 'elephant') return true;
  if (attacker.kind === 'elephant' && defender.kind === 'rat') return false;
  return atk >= def;
}

function neighbours(sq) {
  const col = sq % COLS;
  const out = [];
  if (sq >= COLS) out.push([sq - COLS, -COLS]);
  if (sq < CELLS - COLS) out.push([sq + COLS, COLS]);
  if (col > 0) out.push([sq - 1, -1]);
  if (col < COLS - 1) out.push([sq + 1, 1]);
  return out;
}

/** Can `piece` on `src` end its move on `dst`, given pieces on `board`? */
function landingOk(board, piece, src, dst) {
  if (dst === DEN[piece.owner]) return false;
  const target = board[dst];
  if (!target) return true;
  return canCapture(piece, src, target, dst);
}

/** Every legal move for `side`, sorted by (src, dst) as the referee lists them. */
export function legalMovesFor(board, side) {
  const moves = [];
  for (let src = 0; src < CELLS; src++) {
    const piece = board[src];
    if (!piece || piece.owner !== side) continue;
    for (const [dst, step] of neighbours(src)) {
      if (WATER.has(dst)) {
        if (piece.kind === 'rat' && landingOk(board, piece, src, dst)) moves.push({ src, dst });
        else if (!WATER.has(src) && JUMP_WATER[piece.kind]) {
          // Jump: straight across the whole water run to the first land square.
          let cur = dst;
          let run = 0;
          let blocked = false;
          while (cur !== null && WATER.has(cur)) {
            if (board[cur] && board[cur].kind === 'rat') blocked = true;
            run++;
            const next = cur + step;
            const wraps = Math.abs(step) === 1 && Math.floor(next / COLS) !== Math.floor(cur / COLS);
            cur = next < 0 || next >= CELLS || wraps ? null : next;
          }
          if (cur !== null && !blocked && JUMP_WATER[piece.kind].includes(run)
              && landingOk(board, piece, src, cur)) {
            moves.push({ src, dst: cur });
          }
        }
        continue;
      }
      if (landingOk(board, piece, src, dst)) moves.push({ src, dst });
    }
  }
  moves.sort((a, b) => a.src - b.src || a.dst - b.dst);
  return moves;
}

export function legalMoves(snapshot) {
  if (snapshot.status !== 'playing') return [];
  return legalMovesFor(snapshot.board, snapshot.toPlay);
}

export function openingBoard() {
  const board = new Array(CELLS).fill(undefined);
  for (const side of ['red', 'blue']) {
    OPENING[side].forEach((sq, i) => { board[sq] = { owner: side, kind: ANIMALS[i] }; });
  }
  return board;
}

/** Revision 0. Selecting Blue first changes only who moves first. */
export function openingSnapshot(firstSide = 'red') {
  return {
    rev: 0,
    board: openingBoard(),
    firstSide,
    toPlay: firstSide,
    history: [],
    noCapturePlies: 0,
    status: 'playing',
    winner: undefined,
    reason: '',
  };
}

const sameCell = (a, b) => (!a && !b) || (!!a && !!b && a.owner === b.owner && a.kind === b.kind);
const sameBoard = (a, b) => a.every((cell, i) => sameCell(cell, b[i]));

/**
 * How many times the position (`board`, `toPlay` to move) has occurred in the
 * game, this occurrence included: the threefold rule draws at 3.
 *
 * Only the plies since the last capture can repeat it -- a capture leaves one
 * piece fewer for the rest of the game -- and each of those plies captured
 * nothing, so moving its piece back from `dst` to `src` recovers the position
 * before it exactly. Walking the board back through them visits every earlier
 * position that could match, the starting one included when the game has had
 * no capture, with no replay from the opening and no starting board needed.
 */
export function occurrences(board, toPlay, history, noCapturePlies) {
  const window = Math.min(noCapturePlies, history.length);
  const cells = board.slice();
  let side = toPlay;
  let count = 1;
  for (let i = history.length - 1; i >= history.length - window; i--) {
    const { src, dst } = history[i];
    if (!cells[dst] || cells[src]) break; // a history that does not fit the board
    cells[src] = cells[dst];
    cells[dst] = undefined;
    side = other(side);
    if (side === toPlay && sameBoard(cells, board)) count++;
  }
  return count;
}

/** Result after `mover` moved, in the brief's order. */
function adjudicate(board, mover, dst, noCapturePlies, repeats) {
  const opponent = other(mover);
  if (dst === DEN[opponent]) return { status: 'won', winner: mover, reason: REASONS.den };
  if (!board.some((p) => p && p.owner === opponent)) {
    return { status: 'won', winner: mover, reason: REASONS.elimination };
  }
  if (legalMovesFor(board, opponent).length === 0) {
    return { status: 'won', winner: mover, reason: REASONS.immobilization };
  }
  if (repeats >= REPETITION_OCCURRENCES) {
    return { status: 'drawn', winner: undefined, reason: REASONS.repetition };
  }
  if (noCapturePlies >= NO_CAPTURE_PLIES) {
    return { status: 'drawn', winner: undefined, reason: REASONS.noCapture };
  }
  return { status: 'playing', winner: undefined, reason: '' };
}

/**
 * The status of a bare position with `toPlay` to move, for positions that did
 * not arrive by a move (test corpora, hand-built boards). Same precedence:
 * a piece on the enemy den, a side with no pieces, no legal move, no capture.
 * Positional only: a bare position has no history, so no repetition count.
 */
export function positionStatus(board, toPlay, noCapturePlies) {
  for (const side of ['red', 'blue']) {
    const onDen = board[DEN[other(side)]];
    if (onDen && onDen.owner === side) return { status: 'won', winner: side, reason: REASONS.den };
  }
  for (const side of ['red', 'blue']) {
    if (!board.some((p) => p && p.owner === side)) {
      return { status: 'won', winner: other(side), reason: REASONS.elimination };
    }
  }
  if (legalMovesFor(board, toPlay).length === 0) {
    return { status: 'won', winner: other(toPlay), reason: REASONS.immobilization };
  }
  if (noCapturePlies >= NO_CAPTURE_PLIES) {
    return { status: 'drawn', winner: undefined, reason: REASONS.noCapture };
  }
  return { status: 'playing', winner: undefined, reason: '' };
}

export class RefereeError extends Error {}

/** Commit one legal move; returns the next snapshot (the input is not mutated). */
export function applyMove(snapshot, move) {
  if (snapshot.status !== 'playing') throw new RefereeError('the game is over');
  const legal = legalMovesFor(snapshot.board, snapshot.toPlay);
  if (!legal.some((m) => m.src === move.src && m.dst === move.dst)) {
    throw new RefereeError(`illegal move ${move.src}->${move.dst}`);
  }
  const board = snapshot.board.slice();
  const captured = !!board[move.dst];
  board[move.dst] = board[move.src];
  board[move.src] = undefined;
  const noCapturePlies = captured ? 0 : snapshot.noCapturePlies + 1;
  const toPlay = other(snapshot.toPlay); // terminal snapshots included
  const history = [...snapshot.history, { src: move.src, dst: move.dst }];
  const repeats = occurrences(board, toPlay, history, noCapturePlies);
  const result = adjudicate(board, snapshot.toPlay, move.dst, noCapturePlies, repeats);
  return {
    rev: snapshot.rev + 1,
    board,
    firstSide: snapshot.firstSide,
    toPlay,
    history,
    noCapturePlies,
    ...result,
  };
}

/** A forfeit keeps the board, turn, counters and history; rev advances once. */
export function forfeit(snapshot, loser, reason) {
  return {
    ...snapshot,
    rev: snapshot.rev + 1,
    status: 'forfeited',
    winner: other(loser),
    reason,
  };
}

/** The snapshot at revision `rev` of a game, by replaying its moves. */
export function replayTo(firstSide, history, rev) {
  let s = openingSnapshot(firstSide);
  for (let i = 0; i < rev && i < history.length; i++) s = applyMove(s, history[i]);
  return s;
}
