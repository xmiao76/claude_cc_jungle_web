// The browser conformance host, end to end: the release binary the site
// serves, loaded byte for byte into the host, admitted, and played against the
// fixture opponent in each colour, every seat in its own Worker.
//
// Point JUNGLE_BASE_URL at the deployed site and this is the brief's
// "download from the published site, load those exact bytes" check.

import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';

import { BOARD_REASONS } from '../../public/conformance/lib/referee.mjs';

test('release binary passes admission and wins both colours against the fixture', async ({ page, request }) => {
  test.setTimeout(240_000);
  const manifest = await (await request.get('/arena/manifest.json')).json();
  const bytes = await (await request.get(`/arena/${manifest.file}`)).body();
  const sha = createHash('sha256').update(bytes).digest('hex');
  expect(sha, 'served bytes must hash to the manifest').toBe(manifest.sha256);

  await page.goto('/conformance/?auto=both&speed=0');
  await page.waitForFunction(() => window.__conformance?.booted || window.__conformance?.bootError, null, { timeout: 120_000 });
  const boot = await page.evaluate(() => ({
    error: window.__conformance.bootError ?? null,
    a: window.__conformance.a?.report && {
      ok: window.__conformance.a.report.ok,
      failed: window.__conformance.a.report.failed,
      sha256: window.__conformance.a.report.sha256,
      checks: window.__conformance.a.report.checks.map((c) => c.ok),
    },
    b: window.__conformance.b?.report.ok,
  }));
  expect(boot.error).toBeNull();
  expect(boot.a.failed).toBeNull();
  expect(boot.a.checks).toEqual([true, true, true, true, true, true, true]);
  expect(boot.a.sha256).toBe(manifest.sha256);
  expect(boot.b).toBe(true);

  await page.waitForFunction(() => window.__conformance.done, null, { timeout: 200_000 });
  const results = await page.evaluate(() => window.__conformance.results);
  expect(results).toHaveLength(2);
  const [asRed, asBlue] = results;
  expect(asRed.red.sha256).toBe(manifest.sha256);
  expect(asBlue.blue.sha256).toBe(manifest.sha256);
  for (const r of results) {
    expect(r.status).not.toBe('forfeited');
    expect(BOARD_REASONS).toContain(r.reason);
    expect(r.everyRevisionRendered, r.renderProblem).toBe(true);
    expect(r.boardProblems).toEqual([]);
  }
  expect(asRed.winner).toBe('red');
  expect(asBlue.winner).toBe('blue');

  // Both boards were painted, and seeking straight to a revision repaints them.
  const painted = await page.evaluate(() => ['red', 'blue'].map((s) => {
    const c = document.getElementById(`${s}-board`).getContext('2d');
    const d = c.getImageData(0, 0, 448, 576).data;
    let nonBlank = 0;
    for (let i = 0; i < d.length; i += 4 * 97) if (d[i] + d[i + 1] + d[i + 2] > 30) nonBlank++;
    return nonBlank;
  }));
  expect(painted[0]).toBeGreaterThan(1000);
  expect(painted[1]).toBeGreaterThan(1000);
  await page.locator('#seek').fill('3');
  await expect(page.locator('#seek-out')).toHaveText('3');
});

// The URL `npm start` opens: the host loading the file from release/ (served
// by the local dev server only, so this skips against a deployment).
test('the npm start page plays the release/ file in both colours', async ({ page, request }) => {
  test.setTimeout(240_000);
  const manifest = await (await request.get('/arena/manifest.json')).json();
  const probe = await request.get(`/release/${manifest.file}`);
  // A deployment does not serve release/, and Cloudflare Pages answers an
  // unknown path with 200 and the site's index.html, so 200 alone proves
  // nothing: it must be the wasm.
  const served = probe.ok() && (probe.headers()['content-type'] ?? '').includes('application/wasm');
  test.skip(!served, 'release/ is only served by the local dev server');
  await page.goto(`/conformance/?a=/release/${manifest.file}&auto=both&speed=0`);
  await page.waitForFunction(() => window.__conformance?.done || window.__conformance?.bootError, null, { timeout: 200_000 });
  const r = await page.evaluate(() => ({
    error: window.__conformance.bootError ?? null,
    name: window.__conformance.a?.name,
    sha: window.__conformance.a?.report.sha256,
    results: window.__conformance.results.map((x) => ({ winner: x.winner, reason: x.reason, ok: x.everyRevisionRendered })),
  }));
  expect(r.error).toBeNull();
  expect(r.name).toBe(manifest.file);
  expect(r.sha).toBe(manifest.sha256);
  expect(r.results).toEqual([
    { winner: 'red', reason: expect.any(String), ok: true },
    { winner: 'blue', reason: expect.any(String), ok: true },
  ]);
});
