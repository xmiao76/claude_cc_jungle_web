// Cross-build parity of the *picture*: the standalone site's canvas and the
// Arena component's frame, for the same position, must show the same pieces on
// the same squares -- unflipped and flipped.
//
// The classifier reads each cell's team colour from the pixels alone: red
// pieces are drawn in (r>150, g<100, b<100) reds, blue pieces in a saturated
// blue (b>=195, r<75, g 95-125) that the river tiles never reach. River squares
// are skipped (only rats swim, and the water is blue too); every land, trap and
// den square is compared.

import { test, expect } from '@playwright/test';

const WATER = new Set([22, 23, 25, 26, 29, 30, 32, 33, 36, 37, 39, 40]);

// Runs in the page: classify a 7x9 board image into 'red' | 'blue' | null.
const CLASSIFY = `(data, width, cell, flipped) => {
  const out = [];
  for (let sq = 0; sq < 63; sq++) {
    const disp = flipped ? 62 - sq : sq;
    const x0 = (disp % 7) * cell, y0 = Math.floor(disp / 7) * cell;
    let red = 0, blue = 0;
    for (let y = Math.floor(y0 + cell * 0.08); y < y0 + cell * 0.72; y++) {
      for (let x = Math.floor(x0 + cell * 0.08); x < x0 + cell * 0.92; x++) {
        const i = (Math.floor(y) * width + Math.floor(x)) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        if (r > 150 && g < 100 && b < 100) red++;
        else if (b >= 195 && r < 75 && g >= 95 && g <= 125) blue++;
      }
    }
    const min = cell * cell * 0.02;
    out.push(red > min && red > blue ? 'red' : blue > min ? 'blue' : null);
  }
  return out;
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
  await page.waitForTimeout(400); // let the last animation and flash finish

  const result = await page.evaluate(async (classifySource) => {
    const classify = eval(classifySource); // eslint-disable-line no-eval
    const app = window.__jungle.app;
    const state = window.__jungle.state;

    // The site's canvas, both orientations.
    const site = {};
    for (const flipped of [false, true]) {
      app.renderer.flipped = flipped;
      app.renderer.draw(performance.now() + 10_000);
      const canvas = document.getElementById('board');
      const img = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      site[flipped] = classify(img.data, canvas.width, canvas.width / 7, flipped);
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
    const component = {};
    for (const flipped of [false, true]) {
      game.render(snapshot, flipped, 1000);
      component[flipped] = classify(frame, 448, 64, flipped);
    }
    const truth = state.board.flat().map((pid) => (pid === 0 ? null : pid > 0 ? 'red' : 'blue'));
    return { site, component, truth, plies: state.plyCount };
  }, CLASSIFY);

  expect(result.plies).toBeGreaterThanOrEqual(24);
  for (let sq = 0; sq < 63; sq++) {
    if (WATER.has(sq)) continue;
    for (const flipped of [false, true]) {
      expect(result.site[flipped][sq], `site, square ${sq}, flipped ${flipped}`).toBe(result.truth[sq]);
      expect(result.component[flipped][sq], `component, square ${sq}, flipped ${flipped}`).toBe(result.truth[sq]);
    }
  }
});
