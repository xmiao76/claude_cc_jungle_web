// The page: binds the DOM, the canvas renderer, audio and the menu to the
// GameController (game-controller.js), which owns every game decision.

import { COLS, ROWS, sideName } from './coords.js';
import { BoardRenderer } from './board-renderer.js';
import { BoardInput } from './board-input.js';
import { loadAssets } from './assets.js';
import { EngineClient } from './worker-client.js';
import { AudioManager } from './audio.js';
import { GameController } from './game-controller.js';
import { Panel, describeLastMove, buildLadder, buildParade, buildResultHeads, dropConfetti } from './panel.js';
import { drawDiagrams } from './diagrams.js';
import { setupArenaPanel } from './arena-download.js';
import { setGithubLink } from './github-url.js';
import { engineMode, fetchResource } from './resources.js';

const $ = (id) => document.getElementById(id);
const SPEEDS = ['slow', 'normal', 'fast'];
const [MIN_CELL, MAX_CELL] = [32, 104];
const SHORT_WINDOW = 480; // px: a phone on its side; game.css has the same limit
const RESULT_DELAY_MS = 750; // the last move plays out before the result shows

// The loading screen's stages and their share of the bar. They overlap: the
// bar adds them up, and the caption names the first one still unfinished.
const STAGES = {
  'engine-download': { label: 'Fetching the game engine', share: 50 },
  'engine-compile': { label: 'Waking the engine', share: 15 },
  art: { label: 'Cutting out the animals', share: 25 },
  font: { label: 'Cutting out the letters', share: 10 },
};

class App {
  constructor() {
    this.audio = new AudioManager();
    this.renderer = null;
    this.client = null;
    this.controller = null;
    this.screen = 'loading'; // loading | menu | playing | gameover
    this.progress = {};
    this.calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    // Bound here, not with the game's buttons: it matters when boot fails.
    $('btn-reload').addEventListener('click', () => location.reload());
  }

  // -- boot ---------------------------------------------------------------

  setStage(name, fraction = 0) {
    if (!STAGES[name]) return;
    const done = Math.min(1, Math.max(fraction, this.progress[name] ?? 0));
    this.progress = { ...this.progress, [name]: done };
    const stages = Object.entries(STAGES);
    const percent = Math.round(stages.reduce((sum, [key, s]) => sum + s.share * (this.progress[key] ?? 0), 0));
    const waiting = stages.find(([key]) => (this.progress[key] ?? 0) < 1);
    $('loading-bar').style.width = `${percent}%`;
    $('loading-bar').parentElement.setAttribute('aria-valuenow', String(percent));
    $('loading-stage').textContent = waiting ? `${waiting[1].label}… ${percent}%` : 'Ready';
  }

  async boot() {
    try {
      const t0 = performance.now();
      this.client = new EngineClient({
        onProgress: ({ stage, loaded, total }) => this.setStage(stage, total ? loaded / total : 0),
      });
      const [info, assets] = await Promise.all([
        this.client.init(),
        loadAssets((n, total) => this.setStage('art', n / total)),
        this.loadFonts(),
      ]);
      this.info = info;
      this.build(assets);
      this.showIdentity(info);
      this.setStage('engine-compile', 1);
      this.showScreen('menu');
      requestAnimationFrame(() => this.frame());
      setupArenaPanel()
        .then((m) => { window.__jungle.arena = m; })
        .catch((err) => { $('download-status').textContent = `The Arena file is unavailable: ${err.message}`; });
      window.__jungle.bootMs = Math.round(performance.now() - t0);
      window.__jungle.ready = true;
    } catch (err) {
      this.fatal(`The game engine could not be loaded: ${err.message}`);
    }
  }

  loadFonts() {
    const faces = ['700 12px "Atkinson Hyperlegible"', '12px "Jungle Cut"'];
    const load = (face) => (document.fonts?.load(face) ?? Promise.resolve()).catch(() => {});
    return Promise.all(faces.map(load)).then(() => this.setStage('font', 1));
  }

  /** Everything that needs the art or the engine. */
  build(assets) {
    this.assets = assets;
    this.renderer = new BoardRenderer($('board'), assets, { calm: this.calm });
    this.controller = new GameController({ engine: this.client, view: this.view() });
    this.panel = new Panel();
    this.input = new BoardInput($('board'), {
      renderer: this.renderer,
      controller: this.controller,
      isOpen: () => this.screen === 'playing',
      announce: (text) => { $('board-live').textContent = text; },
      changed: () => { this.dirty = true; },
    });
    window.__jungle.controller = this.controller;
    buildParade($('parade'));
    buildLadder($('ladder'));
    this.bindMenu();
    this.bindGame();
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  /** The engine's own identity: the same values the Arena entrant's info() reports. */
  showIdentity(info) {
    $('id-title').textContent = info.title;
    $('game-byline').textContent = info.title;
    document.title = `Jungle — ${info.title}`;
    $('id-version').textContent = info.gameVersion;
    $('id-model').textContent = info.model;
    $('id-agent').textContent = info.codeAgent;
    const platform = (info.modelPlatform ?? '').trim();
    $('id-platform').textContent = platform;
    $('id-platform-row').hidden = !platform;
    $('id-engine').textContent = info.engineVersion || '—';
    // Where the engine actually runs: a worker, or (single file, when the
    // browser refuses one) the page's main thread.
    const mode = engineMode();
    document.documentElement.dataset.engineMode = mode;
    $('id-runtime').textContent = `${info.runtime}, ${mode === 'worker' ? 'in a Web Worker' : 'on the main thread'}`;
    setGithubLink($('id-github'), info.githubUrl);
  }

  /** The controller's hooks into the page. */
  view() {
    return {
      onState: (state, animation) => {
        this.renderer.state = state;
        window.__jungle.state = state;
        this.input.select(null);
        this.renderer.hover = null;
        if (animation) {
          this.renderer.animateMove(animation.moverPid, animation.move);
          this.audio.play(animation.move.captured ? 'capture' : 'move');
          $('board-live').textContent = describeLastMove(state.history);
        } else {
          this.renderer.clearAnimations();
        }
        this.dirty = true;
      },
      onStatus: () => this.panel.update(this.controller),
      onGameOver: (summary) => this.gameOver(summary),
      onFatal: (message) => this.fatal(message),
      animationDone: () => new Promise((resolve) => {
        const check = () => (this.renderer.hasActiveAnimation() ? setTimeout(check, 30) : resolve());
        check();
      }),
    };
  }

  // -- menu ---------------------------------------------------------------

  bindMenu() {
    const c = this.controller;
    const bind = (selector, setting, value) => {
      for (const btn of document.querySelectorAll(selector)) {
        btn.addEventListener('click', () => { c.configure({ [setting]: value(btn) }); this.syncMenu(); });
      }
    };
    bind('.diff-btn', 'difficulty', (b) => Number(b.dataset.d));
    bind('.first-btn', 'firstSide', (b) => b.dataset.side);
    bind('.side-btn', 'humanSide', (b) => b.dataset.side);
    $('btn-start-hva').addEventListener('click', () => this.start('hva'));
    $('btn-start-ava').addEventListener('click', () => this.start('ava'));
    $('btn-arena').addEventListener('click', () => $('arena-dialog').showModal());
    document.querySelector('.licence').addEventListener('toggle', () => this.showFontLicence(), { once: true });
    $('btn-howto').addEventListener('click', () => {
      $('howto-dialog').showModal();
      drawDiagrams($('howto-dialog'), this.assets);
    });
    for (const dialog of document.querySelectorAll('dialog.big-sheet')) {
      dialog.querySelector('[data-close]').addEventListener('click', () => dialog.close());
      // A click on the dimmed page closes the sheet; its content fills the box.
      dialog.addEventListener('click', (ev) => { if (ev.target === dialog) dialog.close(); });
    }
    this.syncMenu();
  }

  /** The caption font's licence travels with every copy of the page. */
  async showFontLicence() {
    const res = await fetchResource('assets/fonts/OFL.txt').catch(() => null);
    $('font-licence').textContent = res?.ok ? await res.text() : 'SIL Open Font License 1.1: https://openfontlicense.org';
  }

  syncMenu() {
    const s = this.controller.settings;
    const sync = (selector, isOn) => {
      for (const btn of document.querySelectorAll(selector)) {
        btn.classList.toggle('active', isOn(btn));
        btn.setAttribute('aria-pressed', String(isOn(btn)));
      }
    };
    sync('.diff-btn', (b) => Number(b.dataset.d) === s.difficulty);
    sync('.first-btn', (b) => b.dataset.side === s.firstSide);
    sync('.side-btn', (b) => b.dataset.side === s.humanSide);
    const youFirst = s.firstSide === s.humanSide;
    $('who-first').textContent = `${sideName(s.firstSide)} moves first. Against the AI you play ${sideName(s.humanSide)}, `
      + `so ${youFirst ? 'you move first' : 'the AI moves first'}.`;
  }

  // -- game controls --------------------------------------------------------

  bindGame() {
    const c = this.controller;
    $('btn-undo').addEventListener('click', () => c.undo());
    $('btn-flip').addEventListener('click', () => this.setFlipped(!this.renderer.flipped));
    $('btn-mute').addEventListener('click', () => this.toggleMute());
    $('btn-menu').addEventListener('click', () => this.toMenu());
    $('btn-pause').addEventListener('click', () => c.togglePause());
    $('btn-speed').addEventListener('click', () => {
      const next = SPEEDS[(SPEEDS.indexOf(c.settings.avaSpeed) + 1) % SPEEDS.length];
      c.configure({ avaSpeed: next });
      this.panel.update(c);
    });
    for (const id of ['btn-again', 'btn-restart']) $(id).addEventListener('click', () => this.start(c.settings.mode));
    $('btn-review').addEventListener('click', () => this.showScreen('playing'));
    $('btn-tomenu').addEventListener('click', () => this.toMenu());
    document.addEventListener('keydown', (ev) => {
      if (this.screen === 'gameover' && ev.key === 'Escape') this.showScreen('playing');
      if (this.screen !== 'playing' || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const keys = { u: () => c.undo(), f: () => $('btn-flip').click(), m: () => $('btn-mute').click(), Escape: () => this.input.select(null) };
      (keys[ev.key] ?? keys[ev.key.toLowerCase()])?.();
    });
  }

  toggleMute() {
    const muted = this.audio.toggleMute();
    $('mute-label').textContent = muted ? 'Unmute' : 'Mute';
    $('mute-icon').setAttribute('href', muted ? '#i-muted' : '#i-sound');
  }

  setFlipped(flipped) {
    this.renderer.flipped = flipped;
    this.panel.arrange(flipped);
    this.dirty = true;
  }

  // -- screens ------------------------------------------------------------

  showScreen(name) {
    this.screen = name;
    document.body.dataset.screen = name;
    $('loading-overlay').hidden = name !== 'loading';
    $('menu-overlay').hidden = name !== 'menu';
    // The finished board stays in view behind the result.
    $('game-area').hidden = name === 'loading' || name === 'menu';
    // While the result shows, only its own buttons can be reached.
    $('game-area').inert = name === 'gameover';
    $('gameover-overlay').hidden = name !== 'gameover';
    if (name === 'playing') $('board').focus({ preventScroll: true });
    this.dirty = true;
  }

  fatal(message) {
    $('error-text').textContent = message;
    $('error-overlay').hidden = false;
  }

  start(mode) {
    const c = this.controller;
    this.input.select(null);
    this.renderer.clearAnimations();
    // Each side's pieces start at the bottom of their own view: flip for a
    // human playing Blue (the top side).
    this.setFlipped(mode === 'hva' && c.settings.humanSide === 'blue');
    $('btn-pause').hidden = mode !== 'ava';
    $('btn-speed').hidden = mode !== 'ava';
    $('btn-undo').hidden = mode !== 'hva';
    $('btn-menu').classList.toggle('odd', mode === 'hva');
    // The old game must not show while the engine sets up the new one.
    this.renderer.state = null;
    this.panel.clear();
    this.showScreen('playing');
    c.startGame({ mode });
    this.panel.update(c);
  }

  toMenu() {
    this.controller.leave();
    this.input.select(null);
    this.renderer.clearAnimations();
    this.syncMenu();
    this.showScreen('menu');
  }

  gameOver(summary) {
    const { gen, state } = this.controller;
    setTimeout(() => {
      if (gen !== this.controller.gen || !this.controller.state?.terminal || this.screen !== 'playing') return;
      this.audio.play('win');
      const winner = state.winner?.side ?? null;
      $('gameover-overlay').dataset.result = winner ?? 'draw';
      $('gameover-title').textContent = summary.title;
      $('gameover-sub').textContent = summary.sub;
      buildResultHeads($('result-heads'), state);
      if (!this.calm) dropConfetti($('confetti'), winner);
      this.showScreen('gameover');
      $('btn-again').focus({ preventScroll: true });
    }, RESULT_DELAY_MS);
  }

  // -- board --------------------------------------------------------------

  /** The largest whole-pixel cell that fits, by the breakpoints in game.css. */
  resize() {
    const { innerWidth: w, innerHeight: h } = window;
    let width = w - 208 - 280 - 2 * Math.min(34, Math.max(14, w * 0.022)) - 32 - 44;
    let height = h - 20 - 44;
    if (w <= 760) [width, height] = [w - 16 - 28, Infinity];
    else if (h <= SHORT_WINDOW) width = w - 270 - 34 - 32 - 44;
    else if (w <= 1080) [width, height] = [w - 270 - 34 - 32 - 44, h - 20 - 44 - 150];
    const cell = Math.floor(Math.max(MIN_CELL, Math.min(MAX_CELL, width / COLS, height / ROWS)));
    this.renderer.resize(cell);
    document.querySelector('.board-frame').style.setProperty('--cell', `${cell}px`);
    this.dirty = true;
  }

  frame() {
    const now = performance.now();
    if (this.screen === 'playing' || this.screen === 'gameover') {
      if (this.dirty || this.renderer.hover || this.renderer.selected || this.renderer.cursor || this.renderer.needsFrame(now)) {
        this.dirty = false;
        this.renderer.draw(now);
      }
      if (!this.calm) this.panel.turnLeaf(now);
    }
    window.__jungle.frames = (window.__jungle.frames || 0) + 1;
    requestAnimationFrame(() => this.frame());
  }
}

// E2E/test hooks: Playwright drives the app through this handle.
window.__jungle = { ready: false, state: null, app: null, controller: null };

const app = new App();
window.__jungle.app = app;
app.boot();
