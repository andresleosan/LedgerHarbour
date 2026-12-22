import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";

import { defineConfig, mergeConfig, type Plugin } from "vitest/config";

import base from "./vitest.config";

const fastDatabase = fileURLToPath(new URL("./tests/fast/test-database.ts", import.meta.url));

/** The tests of the migrations themselves keep the real path; every other file opens a copy of the migrated template. */
const templateDatabase: Plugin = {
  name: "ledgerharbour:template-database",
  enforce: "pre",
  resolveId(source, importer) {
    if (!/(^|\/)db\/test-database$/.test(source) || !importer) return null;
    return /tests[\\/](fast[\\/]|integration[\\/]postgres[\\/]test-database-migrations)/.test(importer) ? null : fastDatabase;
  },
};

export default mergeConfig(base, defineConfig({
  plugins: [templateDatabase],
  test: {
    globalSetup: ["tests/fast/template-database.setup.ts"],
    // Many files share the machine: the default limits (5 s, 10 s for hooks) would judge its load, not the code.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Half the threads: with a worker per thread (pnpm test), 28 tests ran out of time on this suite.
    maxWorkers: Number(process.env.LH_TEST_WORKERS) || Math.min(16, Math.max(1, Math.floor(availableParallelism() / 2))),
  },
}));
