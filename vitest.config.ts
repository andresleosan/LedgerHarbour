import { fileURLToPath } from "node:url";

import { defineConfig, type Plugin } from "vitest/config";

/** The functions that say who is asking and which books are open, and what the acceptance harness puts in their place. */
const HARNESS_ANSWERS = [
  ["/src/modules/auth/session.ts", "export async function getCurrentIdentity(): Promise<AuthIdentity | null> {", "identity", "AuthIdentity | null"],
  ["/src/modules/persistence/repository-factory.ts", "export function getPersistenceContext(): PersistenceContext {", "persistence", "PersistenceContext"],
];

/**
 * The real modules look first at what `tests/acceptance/harness.ts` set. With `vi.mock`, when several `import()` of a mocked
 * module coincide, only the first gets the mock: the others worked on empty books, so a test of two people at once proved nothing.
 */
const acceptanceHarness: Plugin = {
  name: "ledgerharbour:acceptance-harness",
  enforce: "pre",
  transform(code, id) {
    const answer = HARNESS_ANSWERS.find(([file]) => id.split("?")[0].endsWith(file));
    if (!answer) return null;
    const [file, head, key, type] = answer;
    if (!code.includes(head)) throw new Error(`${file} changed: the acceptance harness cannot answer for it`);
    // On the same line, so that errors keep their line numbers.
    return { code: code.replace(head, `${head} const given = (globalThis as { __acceptance?: { ${key}?: ${type} } }).__acceptance?.${key}; if (given !== undefined) return given;`), map: null };
  },
};

export default defineConfig({
  plugins: [acceptanceHarness],
  // tsconfig keeps jsx: "preserve" for Next; unit tests of client components need it compiled.
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    setupFiles: ["tests/setup.ts"],
    exclude: ["tests/e2e/**"],
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx", "tests/**/*.spec.ts"],
    passWithNoTests: true,
  },
});
