// What surrounds the game: the result, a failed start, the board's frame at
// every window size, and the words a screen reader gets.

import { test, expect } from '@playwright/test';

async function waitForMenu(page) {
  await page.goto('/');
  await expect(page.locator('#menu-overlay')).toBeVisible({ timeout: 30_000 });
  await page.waitForFunction(() => window.__jungle?.ready);
}

/** Two quick AIs play to the end. */
async function finishedGame(page) {
  await waitForMenu(page);
  await page.evaluate(() => {
    const c = window.__jungle.controller;
    c.nodeBudget = { nodes: 1000, seed: 3 };
    c.configure({ avaSpeed: 'fast' });
  });
  await page.click('#btn-start-ava');
  await expect(page.locator('#gameover-overlay')).toBeVisible({ timeout: 150_000 });
}

test('the result keeps the keyboard, closes on Escape and stays on record', async ({ page }) => {
  test.setTimeout(200_000);
  await finishedGame(page);
  await expect(page.locator('#btn-again')).toBeFocused();
  const title = await page.locator('#gameover-title').textContent();
  const reason = await page.locator('#gameover-sub').textContent();

  // Tab goes round the result's own buttons, never into the game behind.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement.closest('#game-area'))).toBeNull();
  }

  await page.keyboard.press('Escape');
  await expect(page.locator('#gameover-overlay')).toBeHidden();
  await expect(page.locator('#status-text')).toHaveText(title);
  await expect(page.locator('#game-sub')).toHaveText(reason);

  // New game starts from here, with nothing left of the old one.
  await page.click('#btn-restart');
  await expect(page.locator('#history-list li').first()).toContainText('1.');
  await expect.poll(() => page.evaluate(() => window.__jungle.state?.plyCount ?? 99)).toBeLessThan(10);
  await expect(page.locator('#gameover-overlay')).toBeHidden();
});

test('an engine that cannot load says so, and Reload tries again', async ({ page }) => {
  await page.route('**/*.wasm', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('#error-overlay')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#error-text')).toContainText('could not be loaded');
  await page.unroute('**/*.wasm');
  await page.click('#btn-reload');
  await expect(page.locator('#menu-overlay')).toBeVisible({ timeout: 30_000 });
});

for (const [width, height] of [[1920, 1080], [1280, 720], [1024, 700], [1024, 600], [834, 1112], [844, 390], [600, 800], [390, 844], [360, 640]]) {
  test(`the board fits its frame and the window at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await waitForMenu(page);
    await page.click('#btn-start-hva');
    await expect(page.locator('#status-text')).toHaveText('Your turn (Red)');
    const frame = await page.locator('.board-frame').boundingBox();
    const board = await page.locator('#board').boundingBox();
    expect(frame.width - board.width).toBeLessThanOrEqual(46);
    expect(frame.x).toBeGreaterThanOrEqual(0);
    expect(frame.x + frame.width).toBeLessThanOrEqual(width);
    expect(board.width / board.height).toBeCloseTo(7 / 9, 2);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    // Side by side, the whole board shows without scrolling.
    if (width > 760) expect(frame.y + frame.height).toBeLessThanOrEqual(height);
    // Everything in the panel is written on its paper, down to the last line.
    const panel = await page.locator('#panel').boundingBox();
    const last = await page.locator('#game-byline').boundingBox();
    expect(last.y + last.height).toBeLessThanOrEqual(panel.y + panel.height);
  });
}

test('moves are spoken, and the marker says where it stands', async ({ page }) => {
  await waitForMenu(page);
  await page.evaluate(() => { window.__jungle.controller.nodeBudget = { nodes: 500, seed: 1 }; });
  await page.click('#btn-start-hva');
  await expect(page.locator('#status-text')).toHaveText('Your turn (Red)');
  await expect(page.locator('#board')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#board-live')).toContainText('D7');
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#board-live')).toHaveText('C7, red wolf');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.locator('#board-live')).toHaveText(/^Blue \w+ \w\d to \w\d/, { timeout: 10_000 });
});

test('the caption font travels with its licence', async ({ page }) => {
  await waitForMenu(page);
  await page.click('#btn-arena');
  await page.locator('.licence summary').click();
  await expect(page.locator('#font-licence')).toContainText('SIL OPEN FONT LICENSE');
});
