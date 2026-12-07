import { defineConfig } from '@playwright/test'

/**
 * Tier 2 of the two test tiers — rendered geometry.
 *
 * `environment: 'node'` in vite.config.ts cannot answer questions about where a
 * layout box lands, so every assertion phrased in rendered CSS pixels lives
 * here instead: Playwright drives a real Chromium against a `vite preview` of
 * the built fixtures route (`/fixtures.html`).
 *
 * `npm test` runs `vitest run && playwright test`, so both tiers run in the
 * existing test step as criteria 1.10 and 1.20 require.
 *
 * The viewport and device scale factor are pinned: the assertions are in CSS
 * pixels, so a different scale factor or window size would change the numbers
 * under the tests rather than reveal anything about the stylesheet.
 */

const PORT = 4173
const BASE_URL = `http://localhost:${PORT}`

export default defineConfig({
  testDir: 'tests/geometry',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'list',
  use: {
    baseURL: BASE_URL,
    browserName: 'chromium',
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  webServer: {
    // The fixtures route is a build entry, so preview needs a fresh build.
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `${BASE_URL}/fixtures.html`,
    reuseExistingServer: !process.env.CI,
    timeout: 240_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
})
