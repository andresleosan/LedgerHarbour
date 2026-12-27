import { randomBytes } from "node:crypto";

import { defineConfig, devices } from "@playwright/test";

// LH-082: a run of tests/e2e/reader starts its server with the local reader's queue (scripts/playwright-server.ts) and a
// reader token made for this run. The workers inherit both from this process; no other folder changes.
if (!process.env.LH_E2E_READER && process.argv.some((argument) => /tests[\\/]e2e[\\/]reader/.test(argument))) process.env.LH_E2E_READER = "worker";
if (process.env.LH_E2E_READER === "worker" && !process.env.LH_E2E_WORKER_TOKEN) process.env.LH_E2E_WORKER_TOKEN = randomBytes(32).toString("base64url");

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  // A slow runner takes twice as long as a quick one (CI run 52055718460, 2026-12-27).
  timeout: process.env.CI ? 180_000 : 90_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // The list reporter puts every test and its duration in the CI log, so ceilings can be checked against real times.
  // The github one writes each failure on the run's own page, where it is read without opening the log.
  reporter: process.env.CI ? [["list"], ["html"], ["github"]] : "html",
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "corepack pnpm exec tsx scripts/playwright-server.ts",
    url: "http://127.0.0.1:3100",
    reuseExistingServer: false,
  },
});
