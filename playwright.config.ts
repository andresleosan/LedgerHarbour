import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // The list reporter puts every test and its duration in the CI log, so ceilings can be checked against real times.
  reporter: process.env.CI ? [["list"], ["html"]] : "html",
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
