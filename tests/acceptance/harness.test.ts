import { afterEach, expect, it } from "vitest";

import { createWorld, type World } from "./harness";

let w: World | undefined;
afterEach(async () => { await w?.close(); w = undefined; });

/** A route loads its modules as it goes, so two people at once ask for the same module at once. With `vi.mock` only the first got the test's. */
it("gives everybody who loads the app at once the books and the person of the test", async () => {
  w = await createWorld("memory");
  const { persistence, owner } = w;
  const contexts = await Promise.all([1, 2, 3, 4].map(() => import("../../src/modules/persistence/repository-factory")));
  expect(contexts.map((module) => module.getPersistenceContext() === persistence)).toEqual([true, true, true, true]);
  const sessions = await Promise.all([1, 2, 3, 4].map(() => import("../../src/modules/auth/session")));
  expect(await Promise.all(sessions.map((module) => module.getCurrentIdentity()))).toEqual([owner, owner, owner, owner]);
});
