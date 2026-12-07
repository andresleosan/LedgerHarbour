import { defineConfig } from "@playwright/test";

import { createPlaywrightServerEnv } from "../playwright-server";

/**
 * Design review capture: its own port so it never collides with the e2e server on 3100.
 * Run it as: LH_DR_PORT=3191 corepack pnpm exec playwright test -c scripts/design-review/playwright.config.ts
 * Set LH_DR_REUSE=1 to use a dev server you started yourself (memory persistence: a restart wipes the seed).
 */
const port = process.env.LH_DR_PORT ?? "3191";
const url = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: ".",
  testMatch: "capture.pw.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 4 * 60 * 60 * 1000,
  expect: { timeout: 30_000 },
  reporter: "list",
  use: { baseURL: url },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: `corepack pnpm dev --hostname 127.0.0.1 --port ${port}`,
    url,
    reuseExistingServer: process.env.LH_DR_REUSE === "1",
    timeout: 240_000,
    stdout: "pipe",
    stderr: "pipe",
    env: { ...createPlaywrightServerEnv(), WATCHPACK_POLLING: "true" } as Record<string, string>,
  },
});
