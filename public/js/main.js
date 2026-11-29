// The page: binds the DOM, the canvas renderer, audio and the menu to the
// GameController (game-controller.js), which owns every game decision.

import { COLS, ROWS, pixelToBoard, pieceSide, sideName } from './coords.js';
import { BoardRenderer, loadAssets } from './board-renderer.js';
import { EngineClient } from './worker-client.js';
import { AudioManager } from './audio.js';
import { GameController } from './game-controller.js';
import { setupArenaPanel } from './arena-download.js';
import { setGithubLink } from './github-url.js';
import { engineMode } from './resources.js';

const $ = (id) => document.getElementById(id);
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'];
const SPEEDS = ['slow', 'normal', 'fast'];

// The loading screen's stages and their share of the bar.
const STAGES = {
  'engine-download': { label: 'Downloading the game engine', from: 0, to: 55 },
  'engine-compile': { label: 'Compiling the engine', from: 55, to: 65 },
  art: { label: 'Loading board and piece art', from: 65, to: 90 },
  font: { label: 'Loading the caption font', from: 90, to: 95 },
  ready: { label: 'Ready', from: 100, to: 100 },
};

class App {
  constructor() {
    this.audio = new AudioManager();
    this.renderer = null;
    this.client = null;
    this.controller = null;
    this.screen = 'loading'; // loading | menu | playing | gameover
    this.selected = null;
    this.progress = {};
  }

  // -- boot ---------------------------------------------------------------

  setStage(name, fraction = 0) {
    const s = STAGES[name];
    if (!s) return;
    const pct = Math.round(s.from + (s.to - s.from) * Math.min(1, fraction));
    this.progress[name] = pct;
    const best = Math.max(...Object.values(this.progress));
    $('loading-bar').style.width = `${best}%`;
    $('loading-bar').parentElement.setAttribute('aria-valuenow', String(best));
    $('loading-stage').textContent = `${s.label}… ${best}%`;
  }

  async boot() {
    try {
      const t0 = performance.now();
      this.client = new EngineClient({
        onProgress: ({ stage, loaded, total }) => this.setStage(stage, total ? loaded / total : 0),
      });
      const fontReady = (document.fonts?.load('700 12px "Atkinson Hyperlegible"') ?? Promise.resolve())
        .catch(() => {})
        .then(() => this.setStage('font', 1));
      const [info, assets] = await Promise.all([
        this.client.init(),
        loadAssets((n, total) => this.setStage('art', n / total)),
        fontReady,
      ]);
      this.info = info;
      this.renderer = new BoardRenderer($('board'), assets);
      this.controller = new GameController({ engine: this.client, view: this.view() });
      window.__jungle.controller = this.controller;
      this.showIdentity(info);
      this.bindUi();
      this.resize();
      window.addEventListener('resize', () => this.resize());
      this.setStage('ready', 1);
      this.showScreen('menu');
      requestAnimationFrame(() => this.frame());
      setupArenaPanel()
        .then((m) => { window.__jungle.arena = m; })
        .catch((err) => { $('download-status').textContent = `The Arena file is unavailable: ${err.message}`; });
      window.__jungle.bootMs = Math.round(performance.now() - t0);
      window.__jungle.ready = true;
    } catch (err) {
      this.fatal(`Failed to load the game engine: ${err.message}`);
    }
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
        this.select(null);
        if (animation) {
          const { move, moverPid } = animation;
          this.renderer.startMoveAnimation(moverPid, move.fc, move.fr, move.tc, move.tr);
          if (move.captured) {
            this.renderer.triggerCaptureFlash(move.tc, move.tr);
            this.audio.play('capture');
          } else {
            this.audio.play('move');
          }
        } else {
          this.renderer.clearAnimations();
        }
      },
      onStatus: () => this.updatePanel(),
      onGameOver: (summary) => this.gameOver(summary),
      onFatal: (message) => this.fatal(message),
      animationDone: () => new Promise((resolve) => {
        const check = () => (this.renderer.hasActiveAnimation() ? setTimeout(check, 30) : resolve());
        check();
      }),
    };
  }

  // -- menu ---------------------------------------------------------------

  bindUi() {
    const c = this.controller;
    for (const btn of document.querySelectorAll('.diff-btn')) {
      btn.addEventListener('click', () => { c.configure({ difficulty: Number(btn.dataset.d) }); this.syncMenu(); });
    }
    for (const btn of document.querySelectorAll('.first-btn')) {
      btn.addEventListener('click', () => { c.configure({ firstSide: btn.dataset.side }); this.syncMenu(); });
    }
    for (const btn of document.querySelectorAll('.side-btn')) {
      btn.addEventListener('click', () => { c.configure({ humanSide: btn.dataset.side }); this.syncMenu(); });
    }
    $('btn-start-hva').addEventListener('click', () => this.start('hva'));
    $('btn-start-ava').addEventListener('click', () => this.start('ava'));
    $('btn-undo').addEventListener('click', () => c.undo());
    $('btn-flip').addEventListener('click', () => this.toggleFlip());
    $('btn-mute').addEventListener('click', () => {
      const muted = this.audio.toggleMute();
      $('btn-mute').textContent = muted ? '🔇 Unmute' : '🔊 Mute';
      $('btn-mute').setAttribute('aria-pressed', String(muted));
    });
    $('btn-menu').addEventListener('click', () => this.toMenu());
    $('btn-pause').addEventListener('click', () => c.togglePause());
    $('btn-speed').addEventListener('click', () => {
      const next = SPEEDS[(SPEEDS.indexOf(c.settings.avaSpeed) + 1) % SPEEDS.length];
      c.configure({ avaSpeed: next });
      this.updatePanel();
    });
    $('btn-again').addEventListener('click', () => this.start(c.settings.mode));
    $('btn-review').addEventListener('click', () => this.showScreen('playing'));
    $('btn-tomenu').addEventListener('click', () => this.toMenu());
    $('btn-reload').addEventListener('click', () => location.reload());
    $('board').addEventListener('click', (ev) => this.onBoardClick(ev));
    document.addEventListener('keydown', (ev) => {
      if (this.screen !== 'playing' || ev.target.closest?.('input, select, textarea')) return;
      if (ev.key === 'u') c.undo();
      if (ev.key === 'f') this.toggleFlip();
      if (ev.key === 'm') $('btn-mute').click();
      if (ev.key === 'Escape') this.select(null);
    });
    this.syncMenu();
  }

  syncMenu() {
    const s = this.controller.settings;
    for (const btn of document.querySelectorAll('.diff-btn')) {
      btn.classList.toggle('active', Number(btn.dataset.d) === s.difficulty);
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.d) === s.difficulty));
    }
    for (const [cls, key] of [['.first-btn', 'firstSide'], ['.side-btn', 'humanSide']]) {
      for (const btn of document.querySelectorAll(cls)) {
        btn.classList.toggle('active', btn.dataset.side === s[key]);
        btn.setAttribute('aria-pressed', String(btn.dataset.side === s[key]));
      }
    }
    const youFirst = s.firstSide === s.humanSide;
    $('who-first').textContent = `${sideName(s.firstSide)} moves first. Against the AI you play ${sideName(s.humanSide)}, `
      + `so ${youFirst ? 'you move first' : 'the AI moves first'}.`;
  }

  // -- screens ------------------------------------------------------------

  showScreen(name) {
    this.screen = name;
    $('loading-overlay').hidden = name !== 'loading';
    $('menu-overlay').hidden = name !== 'menu';
    $('game-area').hidden = name === 'loading' || name === 'menu';
    $('gameover-overlay').hidden = name !== 'gameover';
  }

  fatal(message) {
    $('error-text').textContent = message;
    $('error-overlay').hidden = false;
  }

  start(mode) {
    const c = this.controller;
    this.select(null);
    this.renderer.clearAnimations();
    // Each side's pieces start at the bottom of their own view: flip for a
    // human playing Blue (the top side).
    this.renderer.flipped = mode === 'hva' && c.settings.humanSide === 'blue';
    $('btn-pause').hidden = mode !== 'ava';
    $('btn-speed').hidden = mode !== 'ava';
    $('btn-undo').hidden = mode !== 'hva';
    this.showScreen('playing');
    c.startGame({ mode });
    this.updatePanel();
  }

  toMenu() {
    this.controller.leave();
    this.select(null);
    this.renderer.clearAnimations();
    this.syncMenu();
    this.showScreen('menu');
  }

  toggleFlip() {
    this.renderer.flipped = !this.renderer.flipped;
  }

  gameOver(summary) {
    this.audio.play('win');
    const gen = this.controller.gen;
    // Let the final move's animation play out before the overlay appears.
    setTimeout(() => {
      if (gen !== this.controller.gen || !this.controller.state?.terminal || this.screen !== 'playing') return;
      $('gameover-title').textContent = summary.title;
      $('gameover-sub').textContent = summary.sub;
      this.showScreen('gameover');
      $('game-area').hidden = false; // keep the final board visible
    }, 450);
  }

  // -- board --------------------------------------------------------------

  resize() {
    const narrow = window.innerWidth <= 720;
    const panel = narrow ? 0 : 270;
    const availW = Math.max(window.innerWidth - panel - 64, 240);
    const availH = narrow ? 9999 : Math.max(window.innerHeight - 48, 360);
    const cell = Math.max(36, Math.min(90, Math.floor(availW / COLS), Math.floor(availH / ROWS)));
    this.renderer?.resize(cell);
  }

  frame() {
    if (this.renderer && this.screen !== 'loading' && this.screen !== 'menu') this.renderer.draw();
    window.__jungle.frames = (window.__jungle.frames || 0) + 1;
    requestAnimationFrame(() => this.frame());
  }

  /** Two-click input: select one of your pieces, then a highlighted square. */
  onBoardClick(ev) {
    const c = this.controller;
    if (this.screen !== 'playing' || !c.humanToMove) return;
    const rect = $('board').getBoundingClientRect();
    const sq = pixelToBoard(ev.clientX - rect.left, ev.clientY - rect.top,
      this.renderer.cellSize, this.renderer.flipped);
    if (!sq) { this.select(null); return; }
    const [col, row] = sq;
    const state = c.state;

    if (this.selected) {
      const move = this.renderer.targets.find((m) => m.tc === col && m.tr === row);
      if (move) {
        this.select(null);
        c.humanMove(move);
        return;
      }
    }
    const pid = state.board[row][col];
    if (pid !== 0 && pieceSide(pid) === c.settings.humanSide) {
      const moves = state.legalMoves.filter((m) => m.fc === col && m.fr === row);
      this.select(moves.length ? [col, row] : null, moves);
    } else {
      this.select(null);
    }
  }

  select(square, moves = []) {
    this.selected = square;
    if (!this.renderer) return;
    this.renderer.selected = square;
    this.renderer.targets = square ? moves : [];
  }

  // -- panel --------------------------------------------------------------

  updatePanel() {
    const c = this.controller;
    const state = c.state;
    const { mode, humanSide, difficulty, avaSpeed } = c.settings;
    if (!state) {
      $('status-text').textContent = 'Starting…';
      return;
    }
    const turn = sideName(state.turn);
    let status;
    if (state.terminal) status = 'Game over';
    else if (mode === 'ava') status = c.paused ? `Paused — ${turn} to move` : `${turn} is thinking…`;
    else if (c.aiThinking) status = `The AI (${sideName(c.aiSide)}) is thinking…`;
    else status = state.turn === humanSide ? `Your turn (${turn})` : `${turn} to move`;
    $('status-text').textContent = status;
    $('status-spinner').hidden = !(c.aiThinking || (mode === 'ava' && !c.paused && !state.terminal));
    $('btn-undo').disabled = !c.canUndo;
    $('btn-pause').textContent = c.paused ? '▶ Resume' : '⏸ Pause';
    $('btn-speed').textContent = `⏩ Speed: ${avaSpeed}`;

    const base = mode === 'ava'
      ? `AI vs AI · ${DIFFICULTIES[difficulty]}`
      : `You play ${sideName(humanSide)} · ${DIFFICULTIES[difficulty]}`;
    const s = c.lastSearch;
    $('game-sub').textContent = s && s.depth
      ? `${base} · depth ${s.depth}${s.seldepth > s.depth ? `/${s.seldepth}` : ''}`
      : base;

    $('captured-red').textContent = state.captured.red.join(', ') || '—';
    $('captured-blue').textContent = state.captured.blue.join(', ') || '—';
    $('quiet-count').textContent = String(state.noCapturePlies);

    const list = $('history-list');
    list.replaceChildren(...state.history.map((entry) => {
      const li = document.createElement('li');
      li.textContent = entry.replace(/^\d+\.\s*/, '');
      li.className = entry.includes(' R ') ? 'red' : 'blue';
      return li;
    }));
    list.scrollTop = list.scrollHeight;
  }
}

// E2E/test hooks: Playwright drives the app through this handle.
window.__jungle = { ready: false, state: null, app: null, controller: null };

const app = new App();
window.__jungle.app = app;
app.boot();
