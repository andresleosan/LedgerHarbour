import { defineConfig } from "@playwright/test";

import base from "./playwright.config";

/** Used by scripts/e2e-fast/run.ts, which starts the servers. Same tests, limits and browser as playwright.config.ts. */
const servers = Number(process.env.LH_E2E_FAST_SERVERS) || 1;
const firstPort = Number(process.env.LH_E2E_FAST_PORT) || 3200;
// Playwright loads this file again in each worker, where TEST_PARALLEL_INDEX is that worker's place (0 to workers - 1).
// A worker restarted after a failure keeps its place, so no two workers ever share a server.
const port = firstPort + Number(process.env.TEST_PARALLEL_INDEX ?? 0);

// The longest files start first, so none is left running alone at the end.
const longest = /(foundation[\\/]shell-|year[\\/]|year-reports[\\/]|sales[\\/]|movements[\\/]|money-in-out[\\/](accounts|gates|functions-movements)|tenancy[\\/]|settings[\\/]|payroll[\\/]payroll-ui)[^\\/]*\.spec\.ts$/;

export default defineConfig({
  ...base,
  workers: servers,
  webServer: undefined,
  reporter: [["list"], ["html", { open: "never" }], ["json", { outputFile: ".e2e-fast/results.json" }]],
  outputDir: "test-results/fast",
  use: { ...base.use, baseURL: `http://127.0.0.1:${port}` },
  projects: [
    { ...base.projects![0], name: "chromium-long", testMatch: longest },
    { ...base.projects![0], name: "chromium", testIgnore: longest },
  ],
});
