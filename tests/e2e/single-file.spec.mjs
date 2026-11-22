// The single-file build, opened straight from disk (file://), the way a person
// double-clicks it: no server, and no request may leave the page.

import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RELEASE = fileURLToPath(new URL('../../release/', import.meta.url));
const file = existsSync(RELEASE) ? readdirSync(RELEASE).find((f) => /^claude-jungle-.*\.html$/.test(f)) : null;
const manifest = existsSync(join(RELEASE, 'manifest.json'))
  ? JSON.parse(readFileSync(join(RELEASE, 'manifest.json'), 'utf8')) : null;

test.skip(!file || !manifest, 'run `npm run release` first');

test('the single HTML file plays the full game from file:// with no requests', async ({ page }) => {
  test.setTimeout(120_000);
  const external = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!/^(data|blob|file):/.test(u)) external.push(u);
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(pathToFileURL(join(RELEASE, file)).href);
  await page.waitForFunction(() => window.__jungle?.ready, null, { timeout: 30_000 });
  await expect(page.locator('#error-overlay')).toBeHidden();
  await expect(page.locator('#id-model')).toHaveText(manifest.metadata.model);
  await expect(page.locator('#id-engine')).toContainText(`Claude Jungle ${manifest.metadata.gameVersion}`);
  await expect(page.locator('#id-github')).toHaveAttribute('href', manifest.metadata.githubUrl);
  // All art decoded from the inlined data.
  const missing = await page.evaluate(() => {
    const a = window.__jungle.app.renderer.assets;
    return [...Object.entries(a.tiles), ...Object.entries(a.pieces)].filter(([, img]) => !img).map(([k]) => k);
  });
  expect(missing).toEqual([]);

  // Play: the engine worker runs from a blob, with the inlined wasm.
  await page.click('.diff-btn[data-d="0"]');
  await page.click('#btn-start-hva');
  const cell = await page.evaluate(() => window.__jungle.app.renderer.cellSize);
  const board = page.locator('#board');
  await board.click({ position: { x: 6.5 * cell, y: 6.5 * cell } });
  await board.click({ position: { x: 6.5 * cell, y: 5.5 * cell } });
  await expect.poll(() => page.evaluate(() => window.__jungle.state?.plyCount), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(2);
  await page.click('#btn-undo');
  await expect.poll(() => page.evaluate(() => window.__jungle.state?.plyCount)).toBe(0);

  // Undo while the AI thinks restarts the worker from the same blob.
  await page.click('#btn-menu');
  await page.click('.diff-btn[data-d="2"]');
  await page.click('#btn-start-hva');
  await board.click({ position: { x: 6.5 * cell, y: 6.5 * cell } });
  await board.click({ position: { x: 6.5 * cell, y: 5.5 * cell } });
  await expect(page.locator('#status-text')).toContainText('thinking');
  await page.click('#btn-undo');
  await expect.poll(() => page.evaluate(() => window.__jungle.state?.plyCount)).toBe(0);
  await expect(page.locator('#status-text')).toHaveText('Your turn (Red)');

  expect(external, 'the single file must not request anything').toEqual([]);
  expect(errors).toEqual([]);
});

test('the single HTML file hands out the exact Arena .wasm, verified', async ({ page }) => {
  await page.goto(pathToFileURL(join(RELEASE, file)).href);
  await page.waitForFunction(() => window.__jungle?.ready, null, { timeout: 30_000 });
  await page.locator('#arena-panel summary').click();
  await expect(page.locator('#arena-sha')).toHaveText(manifest.sha256);
  await expect(page.locator('#arena-meta a')).toHaveAttribute('href', manifest.metadata.githubUrl);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-download')]);
  expect(download.suggestedFilename()).toBe(manifest.file);
  const bytes = readFileSync(await download.path());
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest.sha256);
  expect(Buffer.compare(bytes, readFileSync(join(RELEASE, manifest.file)))).toBe(0);
  await expect(page.locator('#download-status')).toContainText('verified');
});
