// End-to-end tests of the standalone game: a real browser, the production
// bundle as served, the real worker and engine.
//
// Games are made reproducible with the controller's node-budget hook
// (`controller.nodeBudget = {nodes, seed}`), which plays the AI through the
// same seeded policy the Arena entrant uses instead of on the clock.

import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';

import { BOARD_REASONS } from '../../public/conformance/lib/referee.mjs';
import { MOVE_TIME_LIMIT_MS, REPLY_RESERVE_MS } from '../../public/js/game-controller.js';

/** What a Hard search gets of its second, and spends unless the move is settled. */
const HARD_SEARCH_MS = MOVE_TIME_LIMIT_MS - REPLY_RESERVE_MS;

async function waitForMenu(page) {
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

const ply = (page) => page.evaluate(() => window.__jungle.state?.plyCount ?? -1);

const GITHUB_URL = 'https://github.com/xmiao76/claude_cc_jungle_web';

test('loads with progress, shows identity, and enables controls', async ({ page }) => {
  await waitForMenu(page);
  await expect(page.locator('#error-overlay')).toBeHidden();
  // The identity agreed for this program, from the engine's own constants.
  await expect(page.locator('#id-title')).toHaveText('Claude-Opus-5.5 · ClaudeCode');
  await expect(page.locator('#game-byline')).toHaveText('Claude-Opus-5.5 · ClaudeCode');
  await expect(page).toHaveTitle('Jungle — Claude-Opus-5.5 · ClaudeCode');
  await expect(page.locator('#id-model')).toHaveText('Claude-Opus-5.5');
  await expect(page.locator('#id-agent')).toHaveText('ClaudeCode');
  await expect(page.locator('#id-platform-row')).toBeVisible();
  await expect(page.locator('#id-platform')).toHaveText('official');
  await expect(page.locator('#id-version')).toHaveText(/^\d+\.\d+\.\d+$/);
  await expect(page.locator('#id-engine')).toContainText('jungle-engine');
  await expect(page.locator('#id-runtime')).toContainText('WebAssembly');
  await expect(page.locator('#id-runtime')).toContainText('in a Web Worker');
  // The platform row shows only when there is a platform (the brief: "when
  // non-empty"); an identity that declares none hides it.
  await page.evaluate(() => window.__jungle.app.showIdentity({ ...window.__jungle.app.info, modelPlatform: '' }));
  await expect(page.locator('#id-platform-row')).toBeHidden();
  await page.evaluate(() => window.__jungle.app.showIdentity(window.__jungle.app.info));
  await expect(page.locator('#id-platform-row')).toBeVisible();
  // The repository link: the same URL info() reports as github-url.
  await expect(page.locator('#id-github')).toHaveText(GITHUB_URL);
  await expect(page.locator('#id-github')).toHaveAttribute('href', GITHUB_URL);
  await expect(page.locator('#id-github')).toHaveAttribute('rel', 'noopener noreferrer');
  await expect(page.locator('#btn-start-hva')).toBeEnabled();
  await expect(page.locator('#loading-overlay')).toBeHidden();
  const bootMs = await page.evaluate(() => window.__jungle.bootMs);
  expect(bootMs).toBeLessThan(15_000);
});

test('human move by clicks gets an AI reply; undo, flip and mute work', async ({ page }) => {
  await waitForMenu(page);
  await page.click('.diff-btn[data-d="0"]');
  await page.click('#btn-start-hva');
  await expect(page.locator('#status-text')).toHaveText('Your turn (Red)');

  // Red rat on (6,6) = square 48, one step north.
  await clickSquare(page, 6, 6);
  await expect.poll(() => page.evaluate(() => window.__jungle.app.renderer.targets.length)).toBeGreaterThan(0);
  await clickSquare(page, 6, 5);
  await expect.poll(() => ply(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(2);
  await expect(page.locator('#history-list li')).toHaveCount(await ply(page));

  // Flip changes the view only.
  const before = await page.evaluate(() => JSON.stringify(window.__jungle.state));
  await page.click('#btn-flip');
  expect(await page.evaluate(() => window.__jungle.app.renderer.flipped)).toBe(true);
  expect(await page.evaluate(() => JSON.stringify(window.__jungle.state))).toBe(before);
  await page.click('#btn-flip');

  // Mute toggles and is announced.
  await page.click('#btn-mute');
  await expect(page.locator('#mute-label')).toHaveText('Unmute');

  await expect(page.locator('#btn-undo')).toBeEnabled();
  await page.click('#btn-undo');
  await expect.poll(() => ply(page)).toBe(0);
  await expect(page.locator('#status-text')).toHaveText('Your turn (Red)');
  await expect(page.locator('#error-overlay')).toBeHidden();
});

test('playing Blue: the AI opens, the board starts flipped, clicks map through the flip', async ({ page }) => {
  await waitForMenu(page);
  await page.click('.diff-btn[data-d="0"]');
  await page.click('.side-btn[data-side="blue"]');
  await expect(page.locator('#who-first')).toContainText('the AI moves first');
  await page.click('#btn-start-hva');
  expect(await page.evaluate(() => window.__jungle.app.renderer.flipped)).toBe(true);
  await expect.poll(() => ply(page), { timeout: 30_000 }).toBe(1);
  await expect(page.locator('#status-text')).toHaveText('Your turn (Blue)');
  // Blue lion on (0,0) = square 0; step to (1,0) if free, else down.
  const target = await page.evaluate(() => {
    const m = window.__jungle.state.legalMoves.find((x) => x.fc === 0 && x.fr === 0);
    return [m.tc, m.tr];
  });
  await clickSquare(page, 0, 0);
  await clickSquare(page, ...target);
  await expect.poll(() => ply(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(3);
});

test('undo while the AI is thinking cancels the search at once', async ({ page }) => {
  await waitForMenu(page);
  await page.click('.diff-btn[data-d="2"]');
  // Hard answers within its second, too soon for the checks below: a node
  // budget (the Arena policy path) keeps the AI thinking for many seconds.
  await page.evaluate(() => { window.__jungle.controller.nodeBudget = { nodes: 40_000_000, seed: 1 }; });
  await page.click('#btn-start-hva');
  await clickSquare(page, 6, 6);
  await clickSquare(page, 6, 5);
  await expect(page.locator('#status-text')).toContainText('thinking');
  // The main thread stays free while the worker searches: the event loop keeps
  // turning. (Measured with message-channel turns, not requestAnimationFrame,
  // which headless browsers throttle for pages that are not in front.)
  const turns = await page.evaluate(() => new Promise((resolve) => {
    const ch = new MessageChannel();
    let n = 0;
    const end = performance.now() + 300;
    ch.port1.onmessage = () => {
      n++;
      if (performance.now() < end) ch.port2.postMessage(0);
      else resolve(n);
    };
    ch.port2.postMessage(0);
  }));
  expect(turns).toBeGreaterThan(50);
  expect(await page.evaluate(() => window.__jungle.controller.aiThinking)).toBe(true);
  // Flip responds during the search.
  await page.click('#btn-flip');
  expect(await page.evaluate(() => window.__jungle.app.renderer.flipped)).toBe(true);
  await page.click('#btn-flip');

  // Timed in the page, from the press to the board going back, so the test
  // driver's own time to find and press the button does not count.
  await page.evaluate(() => {
    document.getElementById('btn-undo').addEventListener('click', () => {
      const pressed = performance.now();
      const look = () => {
        if (window.__jungle.state.plyCount === 0) window.__undoneMs = performance.now() - pressed;
        else setTimeout(look, 5);
      };
      look();
    }, { once: true, capture: true });
  });
  await page.click('#btn-undo');
  await expect.poll(() => ply(page)).toBe(0);
  expect(await page.evaluate(() => window.__undoneMs)).toBeLessThan(1_500);
  await expect(page.locator('#status-text')).toHaveText('Your turn (Red)');
  // The cancelled search's reply never lands: its worker is gone.
  await page.waitForTimeout(1_500);
  expect(await ply(page)).toBe(0);
  await expect(page.locator('#error-overlay')).toBeHidden();
});

// The same cancel on the path players get: a Hard search on the clock, with the
// controller's one-second deadline in flight. The undo is issued in the same
// task as the human move, so it always lands while the worker is searching.
test('undo during a Hard search on the clock cancels it, and its reply never lands', async ({ page }) => {
  await waitForMenu(page);
  await page.click('.diff-btn[data-d="2"]');
  await page.click('#btn-start-hva');
  await page.waitForFunction(() => window.__jungle.controller.humanToMove);
  const during = await page.evaluate(async () => {
    const c = window.__jungle.controller;
    await c.humanMove({ fc: 6, fr: 6, tc: 6, tr: 5 });
    const thinking = c.aiThinking;
    const undone = await c.undo();
    return { thinking, undone, ply: c.state.plyCount };
  });
  expect(during).toEqual({ thinking: true, undone: true, ply: 0 });
  // Well past the cancelled search's second: no reply, no move, no error.
  await page.waitForTimeout(1_500);
  expect(await ply(page)).toBe(0);
  expect(await page.evaluate(() => window.__jungle.controller.aiLatencies)).toEqual([]);
  await expect(page.locator('#status-text')).toHaveText('Your turn (Red)');
  await expect(page.locator('#error-overlay')).toBeHidden();
  // And the next AI move still works, inside its second.
  await clickSquare(page, 6, 6);
  await clickSquare(page, 6, 5);
  await expect.poll(() => ply(page), { timeout: 5_000 }).toBe(2);
  const [latency] = await page.evaluate(() => window.__jungle.controller.aiLatencies);
  expect(latency).toBeLessThanOrEqual(1_000);
});

test('a scripted game against the AI ends at a verified terminal position', async ({ page }) => {
  test.setTimeout(240_000);
  await waitForMenu(page);
  await page.click('.diff-btn[data-d="1"]');
  await page.click('#btn-start-hva');
  await page.evaluate(() => { window.__jungle.controller.nodeBudget = { nodes: 4000, seed: 11 }; });
  // The first human move by clicks, the rest through the controller: the
  // script always plays its first legal move (a weak, deterministic opponent).
  await clickSquare(page, 6, 6);
  await clickSquare(page, 6, 5);
  const result = await page.evaluate(async () => {
    const c = window.__jungle.controller;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (let i = 0; i < 2000 && !c.state.terminal; i++) {
      if (c.humanToMove) await c.humanMove(c.state.legalMoves[0]);
      else await sleep(5);
    }
    return { state: c.state };
  });
  const s = result.state;
  expect(s.terminal).toBe(true);
  expect(BOARD_REASONS).toContain(s.winner.reason);
  // Verify the terminal position independently with the referee.
  const verified = await page.evaluate(async (moves) => {
    const ref = await import('/conformance/lib/referee.mjs');
    let snap = ref.openingSnapshot('red');
    for (const [src, dst] of moves) snap = ref.applyMove(snap, { src, dst });
    return { status: snap.status, winner: snap.winner ?? null, reason: snap.reason };
  }, s.moves);
  expect(verified.reason).toBe(s.winner.reason);
  expect(verified.winner).toBe(s.winner.side);
  await expect(page.locator('#gameover-overlay')).toBeVisible({ timeout: 5_000 });
});

test('a complete AI-vs-AI game through the UI', async ({ page }) => {
  test.setTimeout(240_000);
  await waitForMenu(page);
  await page.click('.first-btn[data-side="blue"]');
  await page.click('#btn-start-ava');
  await page.evaluate(() => {
    const c = window.__jungle.controller;
    c.nodeBudget = { nodes: 3000, seed: 3 };
    c.configure({ avaSpeed: 'fast' });
  });
  await expect(page.locator('#gameover-overlay')).toBeVisible({ timeout: 200_000 });
  const s = await page.evaluate(() => window.__jungle.state);
  expect(s.terminal).toBe(true);
  expect(s.firstSide).toBe('blue');
  expect(BOARD_REASONS).toContain(s.winner.reason);
  await expect(page.locator('#gameover-title')).not.toBeEmpty();
});

test('Download Arena .wasm saves bytes whose SHA-256 matches the manifest', async ({ page, request }) => {
  await waitForMenu(page);
  const manifest = await (await request.get('/arena/manifest.json')).json();
  await page.click('#btn-arena');
  await expect(page.locator('#arena-sha')).toHaveText(manifest.sha256);
  await expect(page.locator('#arena-meta')).toContainText('Claude-Opus-5.5 · ClaudeCode');
  await expect(page.locator('#arena-meta')).toContainText('desktop-jungle-v2');
  await expect(page.locator('#arena-meta')).toContainText('Model platform');
  await expect(page.locator('#arena-meta')).toContainText('official');
  await expect(page.locator('#arena-file')).toHaveText(manifest.file);
  expect(manifest.file).toBe(`claude-opus-5-5-claudecode-${manifest.metadata.gameVersion}.wasm`);
  expect(manifest.metadata.githubUrl).toBe(GITHUB_URL);
  await expect(page.locator('#arena-meta a')).toHaveAttribute('href', GITHUB_URL);
  await expect(page.locator('#arena-meta')).toContainText(GITHUB_URL);
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.click('#btn-download'),
  ]);
  expect(download.suggestedFilename()).toBe(manifest.file);
  const path = await download.path();
  const { readFileSync } = await import('node:fs');
  const bytes = readFileSync(path);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(manifest.sha256);
  await expect(page.locator('#download-status')).toContainText('verified');
});

test('records cold load and AI response time per difficulty', async ({ page }, testInfo) => {
  const browserName = testInfo.project.name; // msedge reports browserName 'chromium'
  test.setTimeout(120_000);
  const t0 = Date.now();
  await waitForMenu(page);
  const coldLoadMs = Date.now() - t0;
  const timings = await page.evaluate(async (searchMs) => {
    const client = window.__jungle.app.client;
    const out = {};
    for (const d of [0, 1, 2]) {
      await client.newGame(d, 'red');
      // As the controller asks: a deadline one second (less its reply
      // reserve) after the request.
      const t = performance.now();
      const res = await client.aiMove({ deadline: Date.now() + searchMs });
      out[['easy', 'medium', 'hard'][d]] = { ms: Math.round(performance.now() - t), depth: res.search.depth, nodes: res.search.nodes };
    }
    return out;
  }, HARD_SEARCH_MS);
  // Outside test-results/, which Playwright clears on every run.
  mkdirSync('reports', { recursive: true });
  writeFileSync(`reports/timings-${browserName}.json`,
    JSON.stringify({ browser: browserName, coldLoadMs, bootMs: await page.evaluate(() => window.__jungle.bootMs), ai: timings }, null, 2));
  expect(timings.hard.ms).toBeLessThanOrEqual(1_000);
  expect(timings.hard.ms).toBeGreaterThan(HARD_SEARCH_MS - 50); // Hard spends its time
});

// jungle_prompt.md, milestone 2: every Hard move in a full game arrives within
// 1 s of its request. On the real clock, as players get it (no node budget),
// measured by the controller from the request to the reply reaching the page.
test('every Hard move of a full AI-vs-AI game arrives within one second', async ({ page }, testInfo) => {
  test.setTimeout(20 * 60_000);
  await waitForMenu(page);
  await page.click('.diff-btn[data-d="2"]');
  await page.evaluate(() => window.__jungle.controller.configure({ avaSpeed: 'fast' }));
  await page.click('#btn-start-ava');
  await expect(page.locator('#gameover-overlay')).toBeVisible({ timeout: 19 * 60_000 });
  const { latencies, state } = await page.evaluate(() => ({
    latencies: window.__jungle.controller.aiLatencies,
    state: window.__jungle.state,
  }));
  expect(state.terminal).toBe(true);
  expect(latencies.length).toBe(state.plyCount);
  const sorted = [...latencies].sort((a, b) => a - b);
  const report = {
    browser: testInfo.project.name,
    plies: state.plyCount,
    result: state.winner,
    maxMs: sorted.at(-1),
    medianMs: sorted[Math.floor(sorted.length / 2)],
    overOneSecond: latencies.filter((ms) => ms > 1000).length,
    latencies,
  };
  mkdirSync('reports', { recursive: true });
  writeFileSync(`reports/hard-game-${report.browser}.json`, JSON.stringify(report, null, 2));
  const late = latencies.flatMap((ms, i) => (ms > 1000 ? [`move ${i + 1}: ${ms} ms`] : []));
  expect(late).toEqual([]);
  // ...and Hard uses its search time: only forced moves and proven results come early.
  expect(report.medianMs).toBeGreaterThan(HARD_SEARCH_MS - 50);
});
