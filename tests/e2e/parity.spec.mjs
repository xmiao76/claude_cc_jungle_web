// Cross-build parity of the *picture*: the standalone site's canvas and the
// Arena component's frame, for the same position, must show the same thing on
// the same squares -- unflipped and flipped.
//
// Both boards are drawn from the same vector art, so the two pictures can be
// compared directly. The site's canvas is scaled to the entrant's 448 x 576 and
// each of its squares is matched against every square of the entrant's frame:
// the closest one must hold the same piece (or none) on the same ground.

import { test, expect } from '@playwright/test';

/** Runs in the page: per square, the site's best match in the entrant's frame. */
const MATCH = `(site, frame, flipped) => {
  const cell = 64, width = 448;
  const origin = (sq) => {
    const at = flipped ? 62 - sq : sq;
    return [(at % 7) * cell, Math.floor(at / 7) * cell];
  };
  const difference = (a, b) => {
    const [ax, ay] = origin(a), [bx, by] = origin(b);
    let sum = 0, n = 0;
    for (let y = 6; y < cell - 4; y += 2) {
      for (let x = 6; x < cell - 6; x += 2) {
        const i = ((ay + y) * width + ax + x) * 4, j = ((by + y) * width + bx + x) * 4;
        for (let k = 0; k < 3; k++) sum += Math.abs(site[i + k] - frame[j + k]);
        n += 3;
      }
    }
    return sum / n;
  };
  return Array.from({ length: 63 }, (_, sq) => {
    let best = sq, least = difference(sq, sq);
    const own = least;
    for (let other = 0; other < 63; other++) {
      const d = difference(sq, other);
      if (d < least) { best = other; least = d; }
    }
    return { best, own };
  });
}`;

test('the site and the Arena component draw the same position the same way', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.waitForFunction(() => window.__jungle?.ready);
  await page.click('#btn-start-hva');
  // A reproducible middle game: both sides through the seeded node-budget AI.
  await page.evaluate(async () => {
    const c = window.__jungle.controller;
    c.nodeBudget = { nodes: 3000, seed: 5 };
    c.configure({ mode: 'ava', avaSpeed: 'fast' });
    await c.startGame({ mode: 'ava' });
  });
  await page.waitForFunction(() => window.__jungle.state?.plyCount >= 24, null, { timeout: 60_000 });
  await page.evaluate(() => { window.__jungle.controller.togglePause(); });
  await page.waitForFunction(() => !window.__jungle.controller.aiThinking);
  await page.waitForFunction(() => !window.__jungle.app.renderer.hasActiveAnimation());

  const result = await page.evaluate(async (matchSource) => {
    const match = eval(matchSource); // eslint-disable-line no-eval
    const app = window.__jungle.app;
    const state = window.__jungle.state;

    // The site's canvas in both orientations, scaled to the entrant's frame.
    const site = {};
    for (const flipped of [false, true]) {
      app.renderer.flipped = flipped;
      app.renderer.draw(performance.now() + 10_000);
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [448, 576];
      const scaled = canvas.getContext('2d', { willReadFrequently: true });
      scaled.imageSmoothingQuality = 'high';
      scaled.drawImage(document.getElementById('board'), 0, 0, 448, 576);
      site[flipped] = scaled.getImageData(0, 0, 448, 576).data;
    }
    app.renderer.flipped = false;

    // The release component, loaded from the same site, same position.
    const jco = await import('/conformance/vendor/jco/dist/jco.js');
    const { transpileEntrant, instantiateEntrant } = await import('/conformance/lib/entrant.mjs');
    await jco.$init;
    const toolkit = {
      generate: (b, o) => jco.callBindgen(() => jco.generate(b, o)),
      importModule: async (src) => import(URL.createObjectURL(new Blob([src], { type: 'text/javascript' }))),
    };
    const manifest = await (await fetch('/arena/manifest.json')).json();
    const bytes = new Uint8Array(await (await fetch(`/arena/${manifest.file}`)).arrayBuffer());
    const entrant = await transpileEntrant(bytes, toolkit);
    let frame = null;
    const game = await instantiateEntrant(entrant, (w, h, rgba) => { frame = Uint8Array.from(rgba); });
    const animals = ['rat', 'cat', 'dog', 'wolf', 'leopard', 'tiger', 'lion', 'elephant'];
    const snapshot = {
      rev: state.plyCount,
      board: state.board.flat().map((pid) => (pid === 0 ? undefined
        : { owner: pid > 0 ? 'red' : 'blue', kind: animals[Math.abs(pid) - 1] })),
      firstSide: state.firstSide,
      toPlay: state.turn,
      history: state.moves.map(([src, dst]) => ({ src, dst })),
      noCapturePlies: state.noCapturePlies,
      status: 'playing',
      winner: undefined,
      reason: '',
    };
    const matches = {};
    for (const flipped of [false, true]) {
      game.render(snapshot, flipped, 1000);
      matches[flipped] = match(site[flipped], frame, flipped);
    }
    return { matches, board: state.board.flat(), plies: state.plyCount };
  }, MATCH);

  expect(result.plies).toBeGreaterThanOrEqual(24);
  for (const flipped of ['false', 'true']) {
    result.matches[flipped].forEach(({ best, own }, sq) => {
      const where = `square ${sq}, flipped ${flipped}`;
      expect(result.board[best], `${where}: looks like square ${best}`).toBe(result.board[sq]);
      expect(own, `${where}: colour difference`).toBeLessThan(14);
    });
  }
});
