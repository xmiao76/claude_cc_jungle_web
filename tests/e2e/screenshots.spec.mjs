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

/** Long enough for a screen's entrance animations to come to rest. */
const SETTLE_MS = 1800;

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
  await page.waitForTimeout(SETTLE_MS);
  await shot(page, '02-menu');

  await page.click('#btn-howto');
  await page.waitForTimeout(400);
  await shot(page, '03-how-to-play');
  await page.keyboard.press('Escape');

  await page.click('#btn-arena');
  await expect(page.locator('#arena-sha')).not.toHaveText('—');
  await page.waitForTimeout(400);
  await shot(page, '04-download-panel');

  // A game: a few plies in, a piece selected with its moves showing.
  await menu(page);
  await page.click('.diff-btn[data-d="0"]');
  await page.click('#btn-start-hva');
  for (const [i, [from, to]] of [[[6, 6], [6, 5]], [[0, 6], [0, 5]], [[6, 5], [6, 4]]].entries()) {
    await clickSquare(page, ...from);
    await clickSquare(page, ...to);
    await page.waitForFunction((n) => window.__jungle.state.plyCount === n, 2 * i + 2, { timeout: 20_000 });
    await expect(page.locator('#status-text')).toContainText('Your turn', { timeout: 20_000 });
  }
  await clickSquare(page, 4, 6);
  await page.waitForTimeout(300);
  await shot(page, '05-board-selection');

  await page.click('#btn-flip');
  await page.waitForTimeout(300);
  await shot(page, '06-board-flipped');
  await page.click('#btn-flip');

  // A finished game: Easy against itself, again if need be until somebody wins.
  await page.click('#btn-menu');
  await page.click('#btn-start-ava');
  await page.evaluate(() => window.__jungle.controller.configure({ avaSpeed: 'fast' }));
  for (let games = 0; games < 8; games++) {
    await expect(page.locator('#gameover-overlay')).toBeVisible({ timeout: 150_000 });
    if (await page.evaluate(() => window.__jungle.state.winner?.side)) break;
    await page.click('#btn-again');
    await expect(page.locator('#gameover-overlay')).toBeHidden();
  }
  await page.waitForTimeout(SETTLE_MS);
  await shot(page, '07-result');
  await page.click('#btn-review');
  await page.waitForTimeout(SETTLE_MS);
  await shot(page, '08-finished-board');

  // The conformance host after both colours against the fixture.
  await page.goto('/conformance/?auto=both&speed=0');
  await page.waitForFunction(() => window.__conformance?.results?.length === 2, null, { timeout: 120_000 });
  await page.waitForTimeout(300);
  await shot(page, '09-conformance-host');

  // The same game on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await menu(page);
  await page.waitForTimeout(SETTLE_MS);
  await shot(page, '10-phone-menu');
  await page.click('.diff-btn[data-d="0"]');
  await page.click('#btn-start-hva');
  await page.waitForTimeout(SETTLE_MS);
  await clickSquare(page, 6, 6);
  await page.waitForTimeout(300);
  await shot(page, '11-phone-board');
});
