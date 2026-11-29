// The Jungle Arena's admission checklist, run against any entrant file.
//
// The seven checks of jungle_prompt.md, in order, stopping at the first
// failure with its reason -- the same thing the Arena's Upload page does. Used
// by the browser conformance host and by `node tools/admission.mjs`.
//
// `toolkit` is the entrant.mjs toolkit plus:
//   componentWit(bytes)   -> the component's WIT text
// and the options:
//   references            -> the contracts check 4 accepts, each
//                            { contract, wit, types, imports, exports } from a
//                            component built from a WIT alone
//                            (referenceContract()): the current
//                            wit/jungle.wit and, as the Arena still admits
//                            them, binaries built against the 9-field metadata
//                            record (wit/legacy/jungle-9-field.wit). The report
//                            names the one that matched; without any, check 4
//                            fails closed. (`reference` alone is one of them.)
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
import { GITHUB_REPO_URL } from '../../js/github-url.js';

export const MAX_BYTES = 25_165_824; // 24 MiB
export const COMPONENT_PREAMBLE = [0x00, 0x61, 0x73, 0x6d, 0x0d, 0x00, 0x01, 0x00];
export const CORE_PREAMBLE = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];
export const TRANSPILE_LIMIT_MS = 30_000;
export const SMOKE_LIMIT_MS = 20_000;
export const MAX_FIELD = 160;
export const METADATA_LIMIT_MS = 20_000;

// WIT order.
export const METADATA_FIELDS = [
  'title', 'gameVersion', 'model', 'codeAgent', 'modelPlatform', 'githubUrl', 'engineVersion', 'runtime',
  'rulesId', 'rulesDigest',
];
/** The fields check 6 lets be empty. */
export const OPTIONAL_FIELDS = new Set(['engineVersion', 'modelPlatform']);
/** The contract names `referenceContract` labels a reference with. */
export const CONTRACT_CURRENT = 'current';
export const CONTRACT_LEGACY = 'legacy-9-field';

const now = () => (globalThis.performance ?? Date).now();

/** A component made from a WIT alone: it has the contract and traps on any call. */
export async function dummyComponent(toolkit, witSource) {
  const core = await toolkit.componentEmbed({ dummy: true, witSource, world: 'competitor' });
  return toolkit.componentNew(core);
}

/** Build a contract reference: a component made from the WIT alone. */
export async function referenceContract(toolkit, witSource, contract = CONTRACT_CURRENT) {
  const component = await dummyComponent(toolkit, witSource);
  const entrant = await transpileEntrant(component, toolkit, { name: 'entrant' });
  return {
    contract,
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
const INVISIBLE_ALL = new RegExp(INVISIBLE.source, 'gu');

/** A string as the Arena displays it: control and invisible formatting characters removed. */
export const stripInvisible = (v) => v.replace(INVISIBLE_ALL, '');

/**
 * The record as the Arena reads it: a binary built against the 9-field
 * metadata record has no `modelPlatform`, which counts as empty.
 */
export function withPlatform(meta) {
  if (typeof meta !== 'object' || meta === null || 'modelPlatform' in meta) return meta;
  return { ...meta, modelPlatform: '' };
}

/**
 * Check #6's verdict on an `info()` record: the first problem, or `null`.
 *
 * Judged both ways, the stricter reading of the brief and the Arena's own
 * loader: every field but `engine-version` and `model-platform` non-empty once
 * control and invisible characters are stripped and the ends trimmed, and at
 * most 160 characters as sent. A 9-field record (no `model-platform`) is
 * judged as having an empty one. The rules identity is compared on the raw
 * strings, and `github-url` must be a GitHub repository URL
 * (../../js/github-url.js).
 */
export function metadataProblem(record) {
  if (typeof record !== 'object' || record === null) return 'info() did not return a metadata record';
  const meta = withPlatform(record);
  if (meta.rulesId !== RULES_ID) return `rules-id ${JSON.stringify(meta.rulesId)}`;
  if (meta.rulesDigest !== RULES_DIGEST) return `rules-digest ${JSON.stringify(meta.rulesDigest)}`;
  for (const field of METADATA_FIELDS) {
    const v = meta[field];
    if (typeof v !== 'string') return `${field} is not a string`;
    if (stripInvisible(v).trim().length === 0 && !OPTIONAL_FIELDS.has(field)) {
      return `${field} is empty${v.length ? ' once invisible characters and spaces are stripped' : ''}`;
    }
    if ([...v].length > MAX_FIELD) return `${field} is longer than ${MAX_FIELD}`;
  }
  if (!GITHUB_REPO_URL.test(stripInvisible(meta.githubUrl).trim())) {
    return 'githubUrl is not a GitHub repository URL (https://github.com/<owner>/<repo>)';
  }
  return null;
}

/** How a transpiled entrant differs from one reference contract, or null. */
function contractProblem(entrant, ref) {
  const imports = JSON.stringify(entrant.imports);
  if (imports !== JSON.stringify(ref.imports)) {
    return `imports ${imports}, expected ${JSON.stringify(ref.imports)}`;
  }
  const exports = JSON.stringify(entrant.exports);
  if (exports !== JSON.stringify(ref.exports)) {
    return `exports ${exports}, expected ${JSON.stringify(ref.exports)}`;
  }
  const types = interfaceTypes(entrant);
  for (const path of new Set([...Object.keys(types), ...Object.keys(ref.types)])) {
    if (types[path] !== ref.types[path]) return `interface types differ in ${path}`;
  }
  return null;
}

export async function admit(bytes, toolkit, {
  references, reference, log = () => {}, makeSeat = inProcessSeat,
} = {}) {
  const refs = references ?? (reference ? [reference] : []);
  const checks = [];
  const report = { ok: false, checks, metadata: null, sha256: null, wit: null, contract: null, failed: null };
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
  if (!refs.length) return fail(4, 'contract', 'no reference contract to compare with');
  // The world text names the interfaces only, so it is the same for every
  // accepted contract; the expanded types below tell them apart.
  const candidates = refs.filter((r) => r.wit === wit);
  if (!candidates.length) {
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
    const problems = candidates.map((ref) => contractProblem(entrant, ref));
    const i = problems.indexOf(null);
    if (i < 0) return fail(4, 'contract', problems[0]);
    report.contract = candidates[i].contract ?? CONTRACT_CURRENT;
  }
  pass(4, 'contract', `imports display, exports game, types equal (${report.contract})`);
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
  report.metadata = withPlatform(meta);
  const problem = metadataProblem(meta);
  if (problem) return fail(6, 'metadata', problem);
  meta = report.metadata;
  for (const field of METADATA_FIELDS) {
    if (stripInvisible(meta[field]) !== meta[field]) log(`note: ${field} contains characters the Arena strips for display`);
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
