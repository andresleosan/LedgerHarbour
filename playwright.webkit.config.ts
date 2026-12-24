import { defineConfig, devices } from "@playwright/test";

import fast from "./playwright.fast.config";

/**
 * The main tasks on an iPhone, with Safari's engine. Only `pnpm test:e2e:webkit` reads this file: the other runs and CI stay
 * on Chromium. The engine is not downloaded by anything here: `corepack pnpm exec playwright install webkit`, once.
 * With LH_E2E_STAND_IN=chromium the same run uses Chromium in its place, to try the setup without the engine.
 */
const port = (Number(process.env.LH_E2E_FAST_PORT) || 3200) + 50 + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const { defaultBrowserType, ...iphone } = devices["iPhone 15"];

export default defineConfig({
  ...fast,
  outputDir: "test-results/webkit",
  projects: [{
    name: "iphone",
    testMatch: /(auth[\\/]login|capture[\\/]first-day|documents[\\/]upload|invoices[\\/]review|experience[\\/](by-ear|members)|movements[\\/]statement-pdf|sales[\\/]sales-ui|gst[\\/]gst-ui)\.spec\.ts$/,
    // Three that change the language in the account menu of the computer, which a phone does not have.
    grepInvert: /shows invalid and oversized validation errors|responsive focus states|follows a later language change/,
    use: { ...iphone, browserName: process.env.LH_E2E_STAND_IN === "chromium" ? "chromium" : defaultBrowserType, baseURL: `http://127.0.0.1:${port}` },
  }],
});
