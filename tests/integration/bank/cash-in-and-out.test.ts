/** «Entradas y salidas de dinero» is what went in and out of the bank: no correction the app wrote for itself, on the screen or in the file. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { CashByMonth } from "../../../src/modules/reports/cash-by-month";
import type { DrillEntry } from "../../../src/modules/reports/ledger-read";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";
import { importLines, wholeBooks } from "../../helpers/whole-books";

describe.each(["memory", "postgres"] as AcceptanceMode[])("money in and out (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;

  beforeAll(async () => {
    restoreDate = pinDate("2026-12-28T10:00:00.000Z");
    w = await createWorld(mode, "cash");
    books = await openBooks(w, "S1");
  }, 120_000);
  afterAll(async () => { restoreDate(); await w.close(); });

  it("says what the bank says however many times a line is filed again", async () => {
    await w.ok("PATCH", `${w.base}/money-accounts/${books.bankAccountId}`, { openingBalance: { yearId: books.yearId, amount: "4210.55" } });
    const lines = await importLines(w, books, [["2026-01-09", "TAKINGS", "1000.00"], ["2026-12-05", "PIER PROPERTIES", "-850.00"], ["2026-12-06", "TAKINGS LATE", "300.00"]]);
    const file = (name: string, heading: string) => w.ok("PATCH", `${w.base}/statement-imports/tray/${lines[name].id}`, { headingId: books.headings[heading] });
    await file("TAKINGS", "Sales");
    await file("TAKINGS LATE", "Sales");
    await file("PIER PROPERTIES", "Phone");
    await w.ok("PATCH", `${w.base}/movements/${lines["PIER PROPERTIES"].id}`, { headingId: books.headings.Premises }).catch(() => file("PIER PROPERTIES", "Premises"));
    await wholeBooks(w, books, 421055 + 100000 - 85000 + 30000);

    const { report } = await w.ok<{ report: CashByMonth }>("GET", `${w.base}/reports/cash?yearId=${books.yearId}`);
    const account = report.accounts.find((candidate) => candidate.key === `bank:${books.bankAccountId}`)!;
    const inAndOut = (month: string) => { const found = account.months.find((candidate) => candidate.month === month)!; return [found.moneyIn.pence, found.moneyOut.pence, found.closing.pence]; };
    expect(account.opening.pence, "what the account began with is not money that came in").toBe(421055);
    expect(inAndOut("2026-01")).toEqual([100000, 0, 521055]);
    expect(inAndOut("2026-12")).toEqual([30000, 85000, 466055]);

    // What a figure opens is what it adds up.
    const december = account.months.find((candidate) => candidate.month === "2026-12")!;
    const opened = async (drill: object) => (await w.ok<{ entries: DrillEntry[]; totalPence: number }>("GET", `${w.base}/reports/entries?drill=${encodeURIComponent(JSON.stringify(drill))}`));
    expect((await opened(december.moneyOut.drill)).entries.map((entry) => entry.narrative)).toEqual(["PIER PROPERTIES"]);
    expect((await opened(december.moneyIn.drill)).totalPence).toBe(30000);
    expect((await opened(account.opening.drill)).totalPence).toBe(421055);
    const csv = (await w.call("GET", `${w.base}/reports/cash?yearId=${books.yearId}&format=csv`)).text;
    expect(csv).toContain("850.00");
    expect(csv).not.toContain("1700.00");
  }, 120_000);
});
