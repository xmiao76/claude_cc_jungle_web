// The single-file build, release/index.html, opened straight from disk
// (file://), the way a person double-clicks it: no server, and no request may
// leave the page. Run in every browser under test, in both engine modes: the
// Web Worker the page starts from its inlined source, and the main-thread
// fallback it uses where a browser refuses that worker (forced here with
// `?engine=main-thread`). Which mode each browser actually ran is written to
// reports/ for docs/RELEASE.md.

import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { applyMove, BOARD_REASONS, openingSnapshot } from '../../public/conformance/lib/referee.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RELEASE = join(ROOT, 'release');
const HTML = join(RELEASE, 'index.html');
const manifest = existsSync(join(RELEASE, 'manifest.json'))
  ? JSON.parse(readFileSync(join(RELEASE, 'manifest.json'), 'utf8')) : null;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

test.skip(!existsSync(HTML) || !manifest, 'run `npm run release` first');

/** Open the file and wait for the engine; `errors` and `external` collect problems. */
async function open(page, query = '') {
  const external = [];
  const errors = [];
  page.on('request', (r) => {
    if (!/^(data|blob|file):/.test(r.url())) external.push(r.url());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${pathToFileURL(HTML).href}${query}`);
  await page.waitForFunction(() => window.__jungle?.ready, null, { timeout: 30_000 });
  await expect(page.locator('#error-overlay')).toBeHidden();
  return { external, errors };
}

/** AI vs AI to the end on small node budgets; the final state, re-refereed in Node. */
async function finishGame(page, seed) {
  // The budget first, so even the first AI move is the seeded node search.
  await page.evaluate((s) => {
    const c = window.__jungle.controller;
    c.nodeBudget = { nodes: 1500, seed: s };
    c.configure({ avaSpeed: 'fast' });
  }, seed);
  await page.click('#btn-start-ava');
  await expect(page.locator('#gameover-overlay')).toBeVisible({ timeout: 150_000 });
  const s = await page.evaluate(() => window.__jungle.state);
  expect(s.terminal).toBe(true);
  expect(BOARD_REASONS).toContain(s.winner.reason);
  // The independent JS referee reaches the same result from the same moves.
  let snap = openingSnapshot(s.firstSide);
  for (const [src, dst] of s.moves) snap = applyMove(snap, { src, dst });
  expect(snap.reason).toBe(s.winner.reason);
  expect(snap.winner ?? null).toBe(s.winner.side);
  return s;
}

function record(testInfo, mode) {
  const dir = join(ROOT, 'reports');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `single-file-${testInfo.project.name}.json`),
    `${JSON.stringify({ browser: testInfo.project.name, mode, date: new Date().toISOString() }, null, 2)}\n`);
}

test('release/SHA256.txt is the committed files\' hashes', () => {
  const lines = readFileSync(join(RELEASE, 'SHA256.txt'), 'utf8').trim().split('\n');
  const listed = Object.fromEntries(lines.map((l) => l.split(/\s+/).reverse()));
  expect(Object.keys(listed).sort()).toEqual(['index.html', manifest.file].sort());
  expect(listed[manifest.file]).toBe(manifest.sha256);
  for (const [file, hash] of Object.entries(listed)) expect(sha256(readFileSync(join(RELEASE, file)))).toBe(hash);
});

test('the single HTML file plays a full game from file:// with no requests', async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const { external, errors } = await open(page);
  const mode = await page.evaluate(() => document.documentElement.dataset.engineMode);
  record(testInfo, mode);
  // Every browser under test runs a worker from the page's own blob (recorded
  // in docs/RELEASE.md); a silent fall to the main thread here would be a
  // regression, not a pass. The fallback has its own tests below.
  expect(mode).toBe('worker');
  await expect(page.locator('#id-title')).toHaveText(manifest.metadata.title);
  await expect(page.locator('#id-version')).toHaveText(manifest.metadata.gameVersion);
  await expect(page.locator('#id-model')).toHaveText(manifest.metadata.model);
  await expect(page.locator('#id-platform')).toHaveText(manifest.metadata.modelPlatform);
  await expect(page.locator('#id-github')).toHaveAttribute('href', manifest.metadata.githubUrl);
  await expect(page.locator('#id-runtime')).toContainText(mode === 'worker' ? 'in a Web Worker' : 'on the main thread');
  // All art decoded from the inlined data.
  const missing = await page.evaluate(() => {
    const assets = window.__jungle.app.renderer.assets;
    return Object.values(assets).flatMap((group) => Object.entries(group))
      .filter(([, img]) => !img?.naturalWidth).map(([name]) => name);
  });
  expect(missing).toEqual([]);

  // Play a move against the AI, then take it back.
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

  if (mode === 'worker') {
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
  }

  // And a whole game, to a verified result.
  await page.click('#btn-menu');
  await finishGame(page, 11);

  expect(external, 'the single file must not request anything').toEqual([]);
  expect(errors).toEqual([]);
});

test('the main-thread fallback plays a full game too', async ({ page }) => {
  test.setTimeout(240_000);
  const { external, errors } = await open(page, '?engine=main-thread');
  expect(await page.evaluate(() => document.documentElement.dataset.engineMode)).toBe('main-thread');
  await expect(page.locator('#id-runtime')).toContainText('on the main thread');
  await page.click('.first-btn[data-side="blue"]');
  const s = await finishGame(page, 5);
  expect(s.firstSide).toBe('blue');
  // A new game after the first restores everything from scratch.
  await page.click('#btn-tomenu');
  await page.click('.diff-btn[data-d="0"]');
  await page.click('.first-btn[data-side="red"]');
  await page.click('#btn-start-hva');
  await expect(page.locator('#status-text')).toHaveText('Your turn (Red)');
  expect(await page.evaluate(() => window.__jungle.state?.plyCount)).toBe(0);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('a browser that refuses the worker falls back on its own', async ({ page }) => {
  test.setTimeout(120_000);
  // The page's Worker constructor throws, as on a browser that forbids
  // workers from blob: URLs on file:// pages: no query parameter, no help.
  await page.addInitScript(() => {
    window.Worker = class { constructor() { throw new DOMException('denied', 'SecurityError'); } };
  });
  const { external, errors } = await open(page);
  expect(await page.evaluate(() => document.documentElement.dataset.engineMode)).toBe('main-thread');
  await expect(page.locator('#id-runtime')).toContainText('on the main thread');
  await page.click('.diff-btn[data-d="0"]');
  await page.click('.first-btn[data-side="red"]');
  await page.click('#btn-start-hva');
  const cell = await page.evaluate(() => window.__jungle.app.renderer.cellSize);
  await page.locator('#board').click({ position: { x: 6.5 * cell, y: 6.5 * cell } });
  await page.locator('#board').click({ position: { x: 6.5 * cell, y: 5.5 * cell } });
  await expect.poll(() => page.evaluate(() => window.__jungle.state?.plyCount), { timeout: 30_000 })
    .toBeGreaterThanOrEqual(2);
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test('a worker that never answers is abandoned for the main thread', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    window.Worker = class { postMessage() {} terminate() {} };
  });
  await open(page);
  expect(await page.evaluate(() => document.documentElement.dataset.engineMode)).toBe('main-thread');
});

test('the single HTML file hands out the exact Arena .wasm, verified', async ({ page }) => {
  await open(page);
  await page.click('#btn-arena');
  await expect(page.locator('#arena-sha')).toHaveText(manifest.sha256);
  await expect(page.locator('#arena-file')).toHaveText(manifest.file);
  await expect(page.locator('#arena-meta a')).toHaveAttribute('href', manifest.metadata.githubUrl);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btn-download')]);
  expect(download.suggestedFilename()).toBe(manifest.file);
  const bytes = readFileSync(await download.path());
  expect(sha256(bytes)).toBe(manifest.sha256);
  expect(Buffer.compare(bytes, readFileSync(join(RELEASE, manifest.file)))).toBe(0);
  await expect(page.locator('#download-status')).toContainText('verified');
});
