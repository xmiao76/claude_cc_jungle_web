// The Jungle Arena's admission checklist, run against any entrant file.
//
// The seven checks of jungle_prompt.md, in order, stopping at the first
// failure with its reason -- the same thing the Arena's Upload page does. Used
// by the browser conformance host and by `node tools/admission.mjs`.
//
// `toolkit` is the entrant.mjs toolkit plus:
//   componentWit(bytes)   -> the component's WIT text
// and the options:
//   reference             -> { wit, types, imports, exports } from a component
//                            built from wit/jungle.wit alone (referenceContract());
//                            without it check 4 fails closed
//   makeSeat(entrant)     -> a seat (see match.mjs) for checks 6 and 7. The
//                            browser host passes Worker seats, so a looping
//                            entrant is terminated at its deadline instead of
//                            freezing the page; the default runs in-process
//                            and is judged on the clock afterwards.

import {
  FRAME_BYTES, FRAME_HEIGHT, FRAME_WIDTH, frameProblem, interfaceTypes, sha256Hex, transpileEntrant,
} from './entrant.mjs';
import { timed } from './match.mjs';
import { RULES_DIGEST, RULES_ID, legalMoves, openingSnapshot } from './referee.mjs';
import { inProcessSeat } from './seat-inprocess.mjs';

export const MAX_BYTES = 25_165_824; // 24 MiB
export const COMPONENT_PREAMBLE = [0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00];
export const CORE_PREAMBLE = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
export const TRANSPILE_LIMIT_MS = 30_000;
export const SMOKE_LIMIT_MS = 20_000;
export const MAX_FIELD = 160;
export const METADATA_LIMIT_MS = 20_000;

const METADATA_FIELDS = [
  'title', 'gameVersion', 'model', 'codeAgent', 'engineVersion', 'runtime', 'rulesId', 'rulesDigest',
];

const now = () => (globalThis.performance ?? Date).now();

/** Build the contract reference: a component made from the WIT alone. */
export async function referenceContract(toolkit, witSource) {
  const core = await toolkit.componentEmbed({ dummy: true, witSource, world: 'competitor' });
  const component = await toolkit.componentNew(core);
  const entrant = await transpileEntrant(component, toolkit, { name: 'entrant' });
  return {
    wit: normalizeWit(await toolkit.componentWit(component)),
    types: interfaceTypes(entrant),
    imports: entrant.imports,
    exports: entrant.exports,
  };
}

export function normalizeWit(text) {
  return text.replace(/\r\n/g, '\n').split('\n').map((l) => l.trimEnd()).join('\n').trim();
}

/** Invisible formatting and control characters the Arena strips for display. */
const INVISIBLE = new RegExp('[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]', 'u');

export async function admit(bytes, toolkit, { reference, log = () => {}, makeSeat = inProcessSeat } = {}) {
  const checks = [];
  const report = { ok: false, checks, metadata: null, sha256: null, wit: null, failed: null };
  const pass = (n, name, detail = '') => { checks.push({ n, name, ok: true, detail }); log(`#${n} ${name}: pass ${detail}`); };
  const fail = (n, name, reason) => {
    checks.push({ n, name, ok: false, detail: reason });
    log(`#${n} ${name}: FAIL ${reason}`);
    report.failed = { n, name, reason };
    return report;
  };

  // 1. Size
  if (bytes.length > MAX_BYTES) return fail(1, 'size', `${bytes.length} bytes > ${MAX_BYTES}`);
  pass(1, 'size', `${bytes.length} bytes`);

  // 2. Header
  const head = [...bytes.slice(0, 8)];
  if (CORE_PREAMBLE.every((b, i) => head[i] === b)) {
    return fail(2, 'header', 'a core module, not a component');
  }
  if (!COMPONENT_PREAMBLE.every((b, i) => head[i] === b)) {
    return fail(2, 'header', `preamble ${head.map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
  }
  pass(2, 'header', 'component preamble');

  // 3. Identity
  report.sha256 = await sha256Hex(bytes);
  pass(3, 'identity', report.sha256);

  // 4. Contract: the WIT world, and the fully expanded types jco derives from it.
  let wit;
  try {
    wit = normalizeWit(await toolkit.componentWit(bytes));
  } catch (e) {
    return fail(4, 'contract', `cannot read the component's WIT: ${e.message ?? e}`);
  }
  report.wit = wit;
  if (!reference) return fail(4, 'contract', 'no reference contract to compare with');
  if (wit !== reference.wit) {
    return fail(4, 'contract', `world differs from wit/jungle.wit:\n${wit}`);
  }

  // 5. Transpilation (also yields the expanded types for #4's second half).
  let entrant;
  const t0 = now();
  try {
    entrant = await transpileEntrant(bytes, toolkit);
  } catch (e) {
    return fail(5, 'transpilation', e.message ?? String(e));
  }
  const transpileMs = now() - t0;
  {
    const imports = JSON.stringify(entrant.imports);
    if (imports !== JSON.stringify(reference.imports)) {
      return fail(4, 'contract', `imports ${imports}, expected ${JSON.stringify(reference.imports)}`);
    }
    const exports = JSON.stringify(entrant.exports);
    if (exports !== JSON.stringify(reference.exports)) {
      return fail(4, 'contract', `exports ${exports}, expected ${JSON.stringify(reference.exports)}`);
    }
    const types = interfaceTypes(entrant);
    for (const path of new Set([...Object.keys(types), ...Object.keys(reference.types)])) {
      if (types[path] !== reference.types[path]) {
        return fail(4, 'contract', `interface types differ in ${path}`);
      }
    }
  }
  pass(4, 'contract', 'imports display, exports game, types equal');
  if (transpileMs > TRANSPILE_LIMIT_MS) {
    return fail(5, 'transpilation', `took ${Math.round(transpileMs)} ms`);
  }
  pass(5, 'transpilation', `${Math.round(transpileMs)} ms`);

  // 6. Metadata, from a fresh instance.
  let meta;
  {
    let seat;
    try {
      const start = now();
      seat = await makeSeat(entrant);
      const left = Math.max(1, METADATA_LIMIT_MS - (now() - start));
      meta = (await timed(seat, left, () => seat.info())).value;
    } catch (e) {
      return fail(6, 'metadata', `info() failed: ${e.message ?? e}`);
    } finally {
      seat?.kill();
    }
  }
  report.metadata = meta;
  if (meta.rulesId !== RULES_ID) return fail(6, 'metadata', `rules-id ${JSON.stringify(meta.rulesId)}`);
  if (meta.rulesDigest !== RULES_DIGEST) return fail(6, 'metadata', `rules-digest ${JSON.stringify(meta.rulesDigest)}`);
  for (const field of METADATA_FIELDS) {
    const v = meta[field];
    if (typeof v !== 'string') return fail(6, 'metadata', `${field} is not a string`);
    // Judged both ways, the stricter reading of the brief: non-empty once
    // control and invisible characters are stripped, and at most 160 as sent.
    const shown = v.replace(new RegExp(INVISIBLE.source, 'gu'), '');
    if (shown.length === 0 && field !== 'engineVersion') {
      return fail(6, 'metadata', `${field} is empty${v.length ? ' once invisible characters are stripped' : ''}`);
    }
    if ([...v].length > MAX_FIELD) return fail(6, 'metadata', `${field} is longer than ${MAX_FIELD}`);
    if (shown !== v) log(`note: ${field} contains characters the Arena strips for display`);
  }
  pass(6, 'metadata', `${meta.title} ${meta.gameVersion}`);

  // 7. Smoke test, on a fresh instance, all of it inside one 20 s budget.
  const s0 = now();
  {
    let seat;
    const left = () => Math.max(1, SMOKE_LIMIT_MS - (now() - s0));
    try {
      seat = await makeSeat(entrant);
      await timed(seat, left(), () => seat.init({ seat: 'red', difficulty: 'medium', seed: 1 }));
      const opening = openingSnapshot('red');
      const legal = legalMoves(opening);
      if (legal.length !== 24) return fail(7, 'smoke test', 'referee opening list is not 24 moves');
      const index = (await timed(seat, left(), () => seat.chooseMove(opening, legal, 1_000))).value;
      if (!Number.isInteger(index) || index < 0 || index > 23) {
        return fail(7, 'smoke test', `choose-move returned ${index}`);
      }
      const frames = [];
      for (const flipped of [false, true]) {
        const { presented, frame } = (await timed(seat, left(), () => seat.render(opening, flipped, 1000))).value;
        if (presented !== 1) return fail(7, 'smoke test', `render(flipped=${flipped}) presented ${presented} frames`);
        const problem = frameProblem(frame);
        if (problem) return fail(7, 'smoke test', problem);
        frames.push(frame);
      }
      report.frames = frames;
      report.openingIndex = index;
    } catch (e) {
      return fail(7, 'smoke test', e.message ?? String(e));
    } finally {
      seat?.kill();
    }
  }
  const smokeMs = now() - s0;
  if (smokeMs > SMOKE_LIMIT_MS) return fail(7, 'smoke test', `took ${Math.round(smokeMs)} ms`);
  pass(7, 'smoke test', `${Math.round(smokeMs)} ms, ${FRAME_WIDTH}x${FRAME_HEIGHT}, ${FRAME_BYTES} bytes`);

  report.ok = true;
  report.entrant = entrant;
  return report;
}
