// An in-process seat for match.mjs and admission.mjs: one fresh component
// instance on the calling thread. Used by the Node tests and as admission's
// default; the browser host uses Worker seats instead, which can be pre-empted.

import { instantiateEntrant } from './entrant.mjs';
import { EntrantError, SeatTerminatedError } from './match.mjs';

/** Errors thrown while the entrant runs are the entrant's (traps, bad lifts). */
function entrantCall(fn) {
  try {
    return fn();
  } catch (e) {
    throw new EntrantError(e?.message ?? String(e));
  }
}

export async function inProcessSeat(entrant) {
  let presented = 0;
  let last = null;
  let game;
  try {
    game = await instantiateEntrant(entrant, (width, height, rgba) => {
      presented++;
      last = { width, height, rgba: Uint8Array.from(rgba) };
    });
  } catch (e) {
    throw new EntrantError(`instantiation failed: ${e?.message ?? e}`);
  }
  const seat = {
    game,
    synchronous: true,
    dead: false,
    live() { if (seat.dead) throw new SeatTerminatedError('seat was terminated'); },
    async info() { seat.live(); return entrantCall(() => game.info()); },
    async init(settings) { seat.live(); entrantCall(() => game.init(settings)); },
    async chooseMove(snapshot, legal, budget) {
      seat.live();
      return entrantCall(() => game.chooseMove(snapshot, legal, budget));
    },
    async render(snapshot, flipped, progress) {
      seat.live();
      const before = presented;
      last = null;
      entrantCall(() => game.render(snapshot, flipped, progress));
      return { presented: presented - before, frame: last };
    },
    kill() { seat.dead = true; },
  };
  return seat;
}
