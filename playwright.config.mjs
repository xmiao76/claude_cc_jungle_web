import { defineConfig, devices } from '@playwright/test';
import { existsSync } from 'node:fs';

// Point the suite at a deployment instead of the local server:
//   JUNGLE_BASE_URL=https://claude-jungle.pages.dev npm run test:e2e
// Same tests, real CDN, real headers — which is the only way to find out that a
// deploy actually serves a working engine rather than a working directory.
const BASE_URL = process.env.JUNGLE_BASE_URL || 'http://localhost:8788';
const isRemote = !BASE_URL.includes('localhost');

// Chromium, Firefox and WebKit (Safari's engine) always; branded Edge when it
// is installed, which it is on Windows. `--project=chromium` narrows a run.
const EDGE_PATHS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  '/opt/microsoft/msedge/msedge',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];
const projects = [
  { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  { name: 'webkit', use: { ...devices['Desktop Safari'] } },
];
if (process.env.JUNGLE_EDGE !== '0' && EDGE_PATHS.some((p) => existsSync(p))) {
  projects.push({ name: 'msedge', use: { ...devices['Desktop Edge'], channel: 'msedge' } });
}

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  retries: 1,
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects,
  ...(isRemote
    ? {}
    : {
        webServer: {
          command: 'node tools/serve.mjs 8788',
          url: 'http://localhost:8788',
          reuseExistingServer: true,
        },
      }),
});
