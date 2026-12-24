/**
 * What an approved purchase leaves in the books, next to its bank lines and its GST. Each case was once wrong with nobody told.
 * `PURCHASE_BOOKS_MODE=postgres` runs the file on PGlite.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});
import { books, buy, closeLab, match, openLab, paper, statement, type Lab } from "./purchase-flows";
import { openItems } from "./s2-flows";

let l: Lab;
vi.setConfig({ testTimeout: 60_000 });
afterEach(async () => { vi.restoreAllMocks(); await closeLab(l); });

const owed = async () => (await openItems(l.w)).map((item) => item.outstandingPence);

describe("an invoice paid in parts", () => {
  it("owes what is left after each payment, and no line may pay more than that", async () => {
    l = await openLab("S1");
    const bill = await buy(l, paper("HALF", "2026-03-20", 100_000), { status: "unpaid" }, 0);
    const lines = await statement(l, [
      { date: "2026-03-25", narrative: "FIRST PART", amountPence: -60_000 },
      { date: "2026-04-02", narrative: "TOO MUCH", amountPence: -160_000 },
      { date: "2026-04-10", narrative: "THE REST", amountPence: -40_000 },
    ]);
    expect((await match(l, lines["FIRST PART"], bill.invoiceId, 60_000)).status).toBe(200);
    expect(await owed()).toEqual([-40_000]);
    const { unpaid } = await l.w.ok<{ unpaid: { creditors: { totalPence: number; ties: boolean } } }>("GET", `${l.w.base}/year-end/${l.books.yearId}`);
    expect(unpaid.creditors).toMatchObject({ totalPence: 40_000, ties: true });

    expect((await match(l, lines["TOO MUCH"], bill.invoiceId, 160_000)).status).toBe(409);
    expect((await match(l, lines["THE REST"], bill.invoiceId, 40_000)).status).toBe(200);
    expect(await owed()).toEqual([]);
    expect(await books(l)).toEqual({ bank: -260_000, "cos.purchases": 100_000, suspense: 160_000 });
  });
});
