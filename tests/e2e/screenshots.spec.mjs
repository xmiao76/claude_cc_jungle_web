// Screenshots of every screen, for the brief's UI review (quality goal 1).
// Not part of the normal suite: it runs only with JUNGLE_SCREENSHOTS=1, on one
// browser, and writes docs/screenshots/*.png.
//
//   JUNGLE_SCREENSHOTS=1 npx playwright test tests/e2e/screenshots.spec.mjs --project=chromium
//
// The Arena entrant's own frames come from `node tools/arena-frames.mjs`.

import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../../docs/screenshots/', import.meta.url));

test.skip(!process.env.JUNGLE_SCREENSHOTS, 'set JUNGLE_SCREENSHOTS=1 to capture screenshots');
test.use({ viewport: { width: 1280, height: 860 } });

const shot = (page, name) => page.screenshot({ path: `${OUT}${name}.png` });

async function menu(page) {
  await page.goto('/');
  await expect(page.locator('#menu-overlay')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => window.__jungle?.ready);
}

async function clickSquare(page, col, row) {
  const { cell, flipped } = await page.evaluate(() => ({
    cell: window.__jungle.app.renderer.cellSize,
    flipped: window.__jungle.app.renderer.flipped,
  }));
  const [dc, dr] = flipped ? [6 - col, 8 - row] : [col, row];
  await page.locator('#board').click({ position: { x: (dc + 0.5) * cell, y: (dr + 0.5) * cell } });
}

test('every screen', async ({ page }) => {
  test.setTimeout(240_000);
  mkdirSync(OUT, { recursive: true });

  // Loading: hold the engine download so the screen stays up.
  let release;
  const held = new Promise((r) => { release = r; });
  await page.route('**/wasm/jungle_wasm_bg.wasm', async (route) => { await held; await route.continue(); });
  await page.goto('/');
  await expect(page.locator('#loading-overlay')).toBeVisible();
  await page.waitForTimeout(400);
  await shot(page, '01-loading');
  release();
  await expect(page.locator('#menu-overlay')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => window.__jungle?.ready);
  await page.unroute('**/wasm/jungle_wasm_bg.wasm');
  await shot(page, '02-menu');

  await page.locator('.rules summary').click();
  await page.locator('.rules').scrollIntoViewIfNeeded();
  await shot(page, '03-how-to-play');
  await page.locator('.rules summary').click();

  await page.locator('#arena-panel summary').click();
  await expect(page.locator('#arena-sha')).not.toHaveText('—');
  await page.locator('#arena-panel').scrollIntoViewIfNeeded();
  await shot(page, '04-download-panel');

  // A game: a few plies in, a piece selected with its moves showing.
  await menu(page);
  await page.click('.diff-btn[data-d="0"]');
  await page.click('#btn-start-hva');
  await page.evaluate(() => { window.__jungle.controller.nodeBudget = { nodes: 2000, seed: 4 }; });
  for (const [from, to] of [[[6, 6], [6, 5]], [[0, 6], [0, 5]], [[6, 5], [6, 4]]]) {
    await clickSquare(page, ...from);
    await clickSquare(page, ...to);
    await expect(page.locator('#status-text')).toContainText('Your turn', { timeout: 20_000 });
  }
  await clickSquare(page, 4, 6);
  await page.waitForTimeout(300);
  await shot(page, '05-board-selection');

  await page.click('#btn-flip');
  await page.waitForTimeout(300);
  await shot(page, '06-board-flipped');
  await page.click('#btn-flip');

  // A finished game: AI vs AI to the end, then the result.
  await page.click('#btn-menu');
  await page.click('#btn-start-ava');
  await page.evaluate(() => {
    const c = window.__jungle.controller;
    c.nodeBudget = { nodes: 1500, seed: 9 };
    c.configure({ avaSpeed: 'fast' });
  });
  await expect(page.locator('#gameover-overlay')).toBeVisible({ timeout: 150_000 });
  await page.waitForTimeout(500);
  await shot(page, '07-result');
  await page.click('#btn-review');
  await page.waitForTimeout(300);
  await shot(page, '08-finished-board');

  // The conformance host after both colours against the fixture.
  await page.goto('/conformance/?auto=both&speed=0');
  await page.waitForFunction(() => window.__conformance?.results?.length === 2, null, { timeout: 120_000 });
  await page.waitForTimeout(300);
  await shot(page, '09-conformance-host');
});
