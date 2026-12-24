/** What used to leave a wrong, lost or double entry in the books without a word, one test each (critique of 24-12-2026). */
import { afterEach, expect, it, vi } from "vitest";
vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});
import { balances, bill, closeLab, lab, purchase, review, statement, type Lab } from "./guard-lab";

let l: Lab | undefined;
vi.setConfig({ testTimeout: 60_000 });
afterEach(async () => { await closeLab(l); l = undefined; });

it("a saved rule leaves the payment of a waiting invoice for the person", async () => {
  l = await lab("S1");
  await l.w.ok("POST", `${l.w.base}/bank/rules`, { descriptionContains: "HARBOUR STATIONERS", headingId: l.books.headings["Phone"] });
  await purchase(l, bill("RULE", "2026-03-20", 10_000, { supplier: "Harbour Stationers", heading: "Phone" }));
  const imported = await statement(l, "2026-03-01", "2026-03-31", [
    { date: "2026-03-25", narrative: "HARBOUR STATIONERS", amountPence: -10_000 },
  ]);
  expect(imported.body).toMatchObject({ imported: 1, codedByRules: 0 });
  expect((await balances(l))["expense.office"]).toBe(10_000);
  const queue = await review(l);
  expect(queue.lines).toHaveLength(1);
  expect(queue.proposals[queue.lines[0].movementId].choice.kind).toBe("invoice");
  // With nothing of theirs waiting, the rule files the line as always.
  await l.w.ok("POST", `${l.w.base}/review/${queue.lines[0].movementId}`, { choice: queue.proposals[queue.lines[0].movementId].choice });
  const next = await statement(l, "2026-04-01", "2026-04-30", [{ date: "2026-04-25", narrative: "HARBOUR STATIONERS", amountPence: -2_500 }], { openingPence: -10_000 });
  expect(next.body).toMatchObject({ imported: 1, codedByRules: 1 });
});
