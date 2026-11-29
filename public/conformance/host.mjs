// Conformance host controller: admission, seat workers, matches, replay.
//
// URL parameters (used by the Playwright suite, handy by hand):
//   ?a=<url>     entrant A (default: the site's bundled release)
//   ?b=<url>     entrant B (default: the fixture opponent)
//   ?auto=both   run both colours as soon as admission passes
//   ?speed=0     render only progress 1000

import * as jco from './vendor/jco/dist/jco.js';
import {
  admit, CONTRACT_CURRENT, CONTRACT_LEGACY, referenceContract, stripInvisible,
} from './lib/admission.mjs';

/** An uploaded entrant's own string, as the Arena would display it. */
const shown = (v) => stripInvisible(String(v ?? ''));
const label = (meta) => `${shown(meta.title)} ${shown(meta.gameVersion)}`;
import {
  EntrantError, SeatTerminatedError, everyRevisionRendered, runMatch, timed,
} from './lib/match.mjs';
import { replayTo } from './lib/referee.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const state = {
  a: null, // { bytes, name, report, entrant }
  b: null,
  seats: null,
  lastMatch: null,
  results: [],
  stop: false,
};
// Exposed for the end-to-end suite.
window.__conformance = state;

function log(line) {
  const el = $('log');
  el.textContent += `${line}\n`;
  el.scrollTop = el.scrollHeight;
}

async function toolkit() {
  await jco.$init;
  return {
    generate: (bytes, opts) => jco.callBindgen(() => jco.generate(bytes, opts)),
    componentWit: (bytes) => jco.componentWit(bytes),
    componentNew: (core) => jco.componentNew(core),
    componentEmbed: (opts) => jco.componentEmbed(opts),
    importModule: async (source) => {
      const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      try { return await import(url); } finally { URL.revokeObjectURL(url); }
    },
  };
}

// -- seats ------------------------------------------------------------------

/** A seat in its own Worker, speaking match.mjs's seat interface. */
function workerSeat(entrant) {
  const worker = new Worker(new URL('./seat-worker.mjs', import.meta.url), { type: 'module' });
  let next = 0;
  const pending = new Map();
  worker.onmessage = ({ data }) => {
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    if (data.ok) p.resolve(data);
    else p.reject(data.kind === 'entrant' ? new EntrantError(data.error) : new Error(data.error));
  };
  worker.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || 'worker error'));
    pending.clear();
  };
  const call = (op, payload = {}) => {
    if (seat.dead) return Promise.reject(new SeatTerminatedError('seat was terminated'));
    const id = ++next;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      worker.postMessage({ id, op, ...payload });
    });
  };
  const seat = {
    dead: false,
    synchronous: false,
    // Loading is part of the 20 s init deadline: init() and info() wait for it.
    async info() { await ready; return (await call('info')).value; },
    async init(settings) { await ready; await call('init', { settings }); },
    async chooseMove(snapshot, legal, budget) { return (await call('choose', { snapshot, legal, budget })).value; },
    async render(snapshot, flipped, progress) {
      const r = await call('render', { snapshot, flipped, progress });
      return { presented: r.presented, frame: r.frame };
    },
    kill() {
      seat.dead = true;
      worker.terminate();
      for (const p of pending.values()) p.reject(new SeatTerminatedError('seat was terminated'));
      pending.clear();
    },
  };
  const ready = call('load', { jsSource: entrant.jsSource, cores: [...entrant.cores] });
  ready.catch(() => {}); // surfaced through init() / info()
  return seat;
}

// -- loading & admission ----------------------------------------------------

async function fetchBytes(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
}

function showAdmission(which, report) {
  const ol = $(`${which}-checks`);
  ol.replaceChildren(...report.checks.map((c) => {
    const li = document.createElement('li');
    li.className = c.ok ? 'ok' : 'fail';
    li.textContent = `${c.ok ? 'pass' : 'FAIL'} - ${c.name}${c.detail ? `: ${c.detail}` : ''}`;
    return li;
  }));
  const dl = $(`${which}-meta`);
  dl.replaceChildren();
  if (report.metadata) {
    for (const [k, v] of Object.entries(report.metadata)) {
      const dt = document.createElement('dt');
      dt.textContent = k;
      const dd = document.createElement('dd');
      dd.textContent = shown(v) || '(empty)';
      dl.append(dt, dd);
    }
  }
}

let kit;
let references;

/** The contracts check 4 accepts: the current WIT and the 9-field legacy one. */
async function loadReferences() {
  const wit = async (url) => {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
    return r.text();
  };
  return [
    await referenceContract(kit, await wit('../arena/jungle.wit'), CONTRACT_CURRENT),
    await referenceContract(kit, await wit('../arena/jungle-9-field.wit'), CONTRACT_LEGACY),
  ];
}

async function loadEntrant(which, bytes, name) {
  $(`${which}-source`).textContent = `${name} - ${bytes.length.toLocaleString()} bytes - checking...`;
  kit ??= await toolkit();
  references ??= await loadReferences();
  const report = await admit(bytes, kit, {
    references,
    makeSeat: async (entrant) => workerSeat(entrant),
    log: (l) => log(`[${which.toUpperCase()}] ${l}`),
  });
  showAdmission(which, report);
  const entry = { bytes, name, report, entrant: report.entrant ?? null };
  $(`${which}-source`).textContent = report.ok
    ? `${name} - ${label(report.metadata)} - sha256 ${report.sha256}`
    : `${name} - rejected at #${report.failed.n} ${report.failed.name}: ${report.failed.reason}`;
  state[which] = entry;
  refreshButtons();
  return entry;
}

function entrantB() {
  return $('b-same').checked ? state.a : state.b;
}

function refreshButtons() {
  const ready = state.a?.report.ok && entrantB()?.report.ok && !state.running;
  for (const id of ['run-a-red', 'run-a-blue', 'run-both']) $(id).disabled = !ready;
  $('stop').disabled = !state.running;
  $('export').disabled = state.results.length === 0;
}

// -- drawing ----------------------------------------------------------------

function paint(side, frame) {
  if (!frame || frame.rgba.length !== 448 * 576 * 4) return;
  const ctx = $(`${side}-board`).getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(frame.rgba.buffer, frame.rgba.byteOffset, frame.rgba.length), 448, 576), 0, 0);
}

// -- matches ----------------------------------------------------------------

function settings() {
  return {
    difficulty: $('difficulty').value,
    seed: Number($('seed').value) >>> 0,
    budget: Number($('budget').value),
    moveDeadlineMs: Number($('deadline').value),
    firstSide: $('first').value,
    progressSteps: $('speed').value === '0' ? [1000] : [333, 667, 1000],
  };
}

async function playMatch(redEntry, blueEntry) {
  // The previous match's seats (kept for its replay) are finished with now.
  state.seats?.red.kill();
  state.seats?.blue.kill();
  state.seats = null;
  const entrants = { red: redEntry.entrant, blue: blueEntry.entrant };
  const seats = { red: workerSeat(entrants.red), blue: workerSeat(entrants.blue) };
  $('red-name').textContent = `- ${label(redEntry.report.metadata)}`;
  $('blue-name').textContent = `- ${label(blueEntry.report.metadata)}`;
  const s = settings();
  log(`match: red=${redEntry.name} blue=${blueEntry.name} ${JSON.stringify(s)}`);
  const result = await runMatch({
    seats,
    ...s,
    flipped: { red: $('red-flip').checked, blue: $('blue-flip').checked },
    maxRevisions: 5_000,
    shouldStop: () => state.stop,
    // A broken board is resynced with a fresh instance, as on the Arena.
    resync: async (side) => {
      $(`${side}-note`).textContent = 'board resynced after a render problem';
      return workerSeat(entrants[side]);
    },
    onEvent(e) {
      if (e.type === 'frame') paint(e.side, e.frame);
      if (e.type === 'snapshot') $('status').textContent = `rev ${e.snapshot.rev} - ${e.snapshot.status} - ${e.snapshot.toPlay} to play`;
    },
  });
  state.seats = result.seats; // kept alive for the replay slider
  if (result.error) log(result.error);
  if (result.stopped) log('stopped');
  const f = result.final;
  const rendered = everyRevisionRendered(result, s.progressSteps);
  const slowest = Math.max(0, ...result.log.moveTimes.red, ...result.log.moveTimes.blue);
  const row = {
    red: { name: redEntry.name, sha256: redEntry.report.sha256, title: redEntry.report.metadata.title },
    blue: { name: blueEntry.name, sha256: blueEntry.report.sha256, title: blueEntry.report.metadata.title },
    settings: s,
    status: f.status,
    winner: f.winner ?? null,
    reason: f.reason,
    revisions: f.rev,
    history: f.history.map((m) => [m.src, m.dst]),
    slowestMoveMs: Math.round(slowest),
    everyRevisionRendered: rendered === null,
    renderProblem: rendered,
    boardProblems: result.log.boardProblems,
    forfeitDetail: result.log.forfeitDetail ?? null,
    resyncs: result.log.resyncs,
    error: result.error ?? null,
    stopped: !!result.stopped,
  };
  state.results.push(row);
  state.lastMatch = { result, firstSide: s.firstSide };
  const tr = document.createElement('tr');
  const outcome = result.error ? result.error
    : result.stopped ? `stopped at rev ${f.rev}`
      : `${f.status}${f.winner ? ` - ${f.winner}` : ''} - ${f.reason}`;
  for (const cell of [row.red.title, row.blue.title, outcome, f.rev, `${row.slowestMoveMs} ms`,
    rendered === null ? 'yes' : rendered]) {
    const td = document.createElement('td');
    td.textContent = String(cell);
    tr.append(td);
  }
  $('results').tBodies[0].append(tr);
  log(`result: ${f.status} ${f.winner ?? ''} ${f.reason} at rev ${f.rev}`);
  const seek = $('seek');
  seek.max = String(f.rev);
  seek.value = String(f.rev);
  seek.disabled = false;
  $('seek-out').textContent = String(f.rev);
  return row;
}

async function run(pairs) {
  state.running = true;
  state.stop = false;
  $('seek').disabled = true; // replay is for a finished match only
  refreshButtons();
  try {
    for (const [red, blue] of pairs) {
      if (state.stop) break;
      await playMatch(red, blue);
    }
    $('status').textContent = 'done';
  } catch (e) {
    log(`error: ${e.message ?? e}`);
    $('status').textContent = `error: ${e.message ?? e}`;
  } finally {
    state.running = false;
    state.done = true;
    refreshButtons();
  }
}

/** Seek: render one revision straight from its snapshot at progress 1000. */
async function seek(rev) {
  if (state.running || !state.lastMatch || !state.seats) return;
  const { result, firstSide } = state.lastMatch;
  const snap = rev === result.final.rev ? result.final : replayTo(firstSide, result.final.history, rev);
  $('seek-out').textContent = String(rev);
  for (const side of ['red', 'blue']) {
    const seat = state.seats[side];
    try {
      const { value } = await timed(seat, 2_000, () => seat.render(snap, $(`${side}-flip`).checked, 1000));
      paint(side, value.frame);
    } catch (e) {
      $(`${side}-note`).textContent = `render failed: ${e.message ?? e}`;
    }
  }
}

// -- wiring -----------------------------------------------------------------

$('run-a-red').onclick = () => run([[state.a, entrantB()]]);
$('run-a-blue').onclick = () => run([[entrantB(), state.a]]);
$('run-both').onclick = () => run([[state.a, entrantB()], [entrantB(), state.a]]);
$('stop').onclick = () => { state.stop = true; };
$('seek').oninput = (e) => seek(Number(e.target.value));
$('red-flip').onchange = () => seek(Number($('seek').value));
$('blue-flip').onchange = () => seek(Number($('seek').value));
$('b-same').onchange = refreshButtons;
$('export').onclick = () => {
  const blob = new Blob([JSON.stringify({ host: location.href, date: new Date().toISOString(), results: state.results }, null, 2)],
    { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'conformance-results.json';
  a.click();
  URL.revokeObjectURL(a.href);
};
for (const which of ['a', 'b']) {
  $(`${which}-file`).onchange = async (e) => {
    const file = e.target.files[0];
    if (file) await loadEntrant(which, new Uint8Array(await file.arrayBuffer()), file.name);
  };
}
if (params.get('speed') === '0') $('speed').value = '0';

async function boot() {
  try {
    let aUrl = params.get('a');
    if (!aUrl) {
      const manifest = await (await fetch('../arena/manifest.json', { cache: 'no-store' })).json();
      aUrl = `../arena/${manifest.file}`;
    }
    const bUrl = params.get('b') ?? './fixture/jungle-fixture-1.0.0.wasm';
    await loadEntrant('a', await fetchBytes(aUrl), aUrl.split('/').pop());
    await loadEntrant('b', await fetchBytes(bUrl), bUrl.split('/').pop());
    state.booted = true;
    if (params.get('auto') === 'both' && state.a.report.ok && state.b.report.ok) {
      await run([[state.a, state.b], [state.b, state.a]]);
    }
  } catch (e) {
    log(`boot failed: ${e.message ?? e}`);
    $('status').textContent = `error: ${e.message ?? e}`;
    state.bootError = String(e.message ?? e);
  }
}
boot();
