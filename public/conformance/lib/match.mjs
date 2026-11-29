// Run one Arena-style match between two seats, refereed by referee.mjs.
//
// A seat is anything with this async interface (the browser host runs each in
// its own Worker; Node tests run them in-process):
//
//   init(settings)                       -> void
//   chooseMove(snapshot, legal, budget)  -> index
//   render(snapshot, flipped, progress)  -> { presented, frame }
//   kill()                               -> stop it for good
//   synchronous                          -> true if calls cannot be pre-empted
//
// Seats throw `EntrantError` for a fault inside the entrant (a trap, a bad
// value lifted from it); anything else they throw is a host failure.
//
// The runner owns the official position, exactly as the Arena's referee does:
// it hands the side to move the snapshot and its sorted legal list, checks
// the returned index, commits the move, and has *both* seats render every
// revision. Following the brief:
//   * a missed move deadline, a trap inside choose-move, or an index outside the
//     list forfeits the game (`timeout`, `trap`, `invalid-move`);
//   * a render that misses its deadline, traps, or presents a bad frame only
//     marks that board -- and, if a `resync(side)` is supplied, the seat is
//     replaced by a fresh instance, as the Arena offers;
//   * a host failure is a system error: the match stops with `error` set and
//     no forfeit is recorded.
//
// Two options exist for strength matches rather than conformance runs:
// `render: false` skips every render call, and `openingPlies` are committed by
// the runner itself, as ordinary recorded revisions, before the seats move.
// A conformance run uses neither.

import { applyMove, forfeit, legalMoves, openingSnapshot, REASONS } from './referee.mjs';
import { frameProblem } from './entrant.mjs';

export const DEFAULTS = Object.freeze({
  firstSide: 'red',
  difficulty: 'medium',
  seed: 20261120,
  budget: 20_000,
  initDeadlineMs: 20_000,
  moveDeadlineMs: 5_000,
  renderDeadlineMs: 2_000,
  progressSteps: [333, 667, 1000],
  maxRevisions: 5_000,
  render: true,
  openingPlies: [],
});

export class DeadlineError extends Error {}
/** A fault inside the entrant itself: a trap, or invalid data lifted from it. */
export class EntrantError extends Error {}
/** A call to a seat that was already terminated (after a missed deadline). */
export class SeatTerminatedError extends Error {}

const boardFault = (e) => e instanceof EntrantError || e instanceof DeadlineError
  || e instanceof SeatTerminatedError;

const now = () => (globalThis.performance ?? Date).now();

/** Run `fn` against a deadline; a seat that misses it is killed. */
export async function timed(seat, ms, fn) {
  const start = now();
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new DeadlineError(`missed its ${ms} ms deadline`)), ms);
  });
  try {
    const value = await Promise.race([Promise.resolve().then(fn), deadline]);
    // A synchronous (in-process) seat cannot be pre-empted, so it is judged on
    // the clock afterwards, exactly as if it had been. A worker seat is judged
    // by the race alone: main-thread delay after an on-time reply is not its fault.
    if (seat.synchronous && now() - start > ms) {
      throw new DeadlineError(`took ${Math.round(now() - start)} ms, deadline ${ms} ms`);
    }
    return { value, elapsed: now() - start };
  } catch (e) {
    if (e instanceof DeadlineError) seat.kill?.();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {object} opts
 * @param {{red: object, blue: object}} opts.seats
 * @param {{red: boolean, blue: boolean}} [opts.flipped] each seat's view
 * @param {(event: object) => void} [opts.onEvent] progress callback (its errors are ignored)
 * @param {() => boolean} [opts.shouldStop] checked before every move
 * @param {(side: string) => Promise<object>} [opts.resync] a fresh seat for a broken board
 */
export async function runMatch(opts) {
  const o = { ...DEFAULTS, ...opts };
  const seats = { ...o.seats };
  const flipped = o.flipped ?? { red: false, blue: true };
  const settingsFor = (side) => ({ seat: side, difficulty: o.difficulty, seed: o.seed });
  const emit = (event) => {
    try { o.onEvent?.(event); } catch (e) { globalThis.console?.warn?.('onEvent failed', e); }
  };
  const log = {
    renders: { red: [], blue: [] }, // per revision: valid frames presented
    boardProblems: [],
    resyncs: [],
    moveTimes: { red: [], blue: [] },
    snapshots: [],
  };

  let s = openingSnapshot(o.firstSide);
  const record = (snap) => { log.snapshots.push(snap); emit({ type: 'snapshot', snapshot: snap }); };

  async function resync(side, rev, why) {
    log.resyncs.push({ side, rev, why });
    if (!o.resync) return;
    seats[side].kill?.();
    seats[side] = await o.resync(side);
    await timed(seats[side], o.initDeadlineMs, () => seats[side].init(settingsFor(side)));
  }

  async function renderAll(snap, steps) {
    if (!o.render) return;
    for (const side of ['red', 'blue']) {
      // A seat killed for a missed deadline gets a fresh instance (resync)
      // before it is asked to draw again, as on the Arena.
      if (seats[side].dead) await resync(side, snap.rev, 'seat was terminated');
      let valid = 0;
      for (const progress of steps) {
        let problem = null;
        let frame = null;
        try {
          const { value } = await timed(seats[side], o.renderDeadlineMs,
            () => seats[side].render(snap, flipped[side], progress));
          frame = value.frame;
          problem = value.presented !== 1 ? `presented ${value.presented} frames` : frameProblem(frame);
        } catch (e) {
          problem = e.message ?? String(e);
          if (!boardFault(e)) throw e; // host failure
        }
        if (problem) {
          log.boardProblems.push({ side, rev: snap.rev, progress, problem });
          await resync(side, snap.rev, problem);
          break; // this board is marked for this revision; carry on with the match
        }
        valid++;
        emit({ type: 'frame', side, rev: snap.rev, progress, frame });
      }
      log.renders[side][snap.rev] = valid;
    }
  }

  try {
    // init: a seat that cannot start forfeits before the first move. The
    // deadline covers compiling and instantiating it as well (the seat's
    // init awaits its own loading).
    for (const side of ['red', 'blue']) {
      try {
        await timed(seats[side], o.initDeadlineMs, () => seats[side].init(settingsFor(side)));
      } catch (e) {
        if (!(e instanceof DeadlineError) && !(e instanceof EntrantError)) throw e;
        s = forfeit(s, side, e instanceof DeadlineError ? REASONS.timeout : REASONS.trap);
        log.forfeitDetail = `${side} init: ${e.message ?? e}`;
        record(s);
        await renderAll(s, [1000]);
        return { final: s, log, seats };
      }
    }

    record(s);
    await renderAll(s, [1000]);

    for (const m of o.openingPlies) {
      if (s.status !== 'playing') break;
      s = applyMove(s, m); // throws on an illegal ply: a host failure
      record(s);
      await renderAll(s, o.progressSteps);
    }

    while (s.status === 'playing' && s.rev < o.maxRevisions) {
      if (o.shouldStop?.()) return { final: s, log, seats, stopped: true };
      const side = s.toPlay;
      const legal = legalMoves(s);
      let index;
      try {
        const { value, elapsed } = await timed(seats[side], o.moveDeadlineMs,
          () => seats[side].chooseMove(s, legal, o.budget));
        index = value;
        log.moveTimes[side].push(elapsed);
      } catch (e) {
        if (!(e instanceof DeadlineError) && !(e instanceof EntrantError)) throw e;
        s = forfeit(s, side, e instanceof DeadlineError ? REASONS.timeout : REASONS.trap);
        log.forfeitDetail = `${side}: ${e.message ?? e}`;
        record(s);
        await renderAll(s, [1000]);
        break;
      }
      if (!Number.isInteger(index) || index < 0 || index >= legal.length) {
        s = forfeit(s, side, REASONS.invalidMove);
        log.forfeitDetail = `${side} returned ${index} for a list of ${legal.length}`;
        record(s);
        await renderAll(s, [1000]);
        break;
      }
      s = applyMove(s, legal[index]);
      record(s);
      await renderAll(s, o.progressSteps);
    }
    return { final: s, log, seats };
  } catch (e) {
    // A host failure: not a board result, and not the entrant's forfeit.
    return { final: s, log, seats, error: `system error: ${e.message ?? e}` };
  }
}

/** Did both boards present every expected frame, valid, for every revision? */
export function everyRevisionRendered(result, steps = DEFAULTS.progressSteps) {
  const { final, log } = result;
  if (result.error) return result.error;
  if (log.boardProblems.length) {
    const p = log.boardProblems[0];
    return `${p.side} board problem at revision ${p.rev}: ${p.problem}`;
  }
  for (let rev = 0; rev <= final.rev; rev++) {
    const snap = log.snapshots.find((x) => x.rev === rev);
    if (!snap) return `revision ${rev} was never recorded`;
    const expected = rev === 0 || snap.status === 'forfeited' ? 1 : steps.length;
    for (const side of ['red', 'blue']) {
      if (log.renders[side][rev] !== expected) {
        return `${side} presented ${log.renders[side][rev]} frames for revision ${rev}, expected ${expected}`;
      }
    }
  }
  return null;
}
