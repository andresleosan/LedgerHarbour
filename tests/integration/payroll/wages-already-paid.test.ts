/** Wages the bank already paid, filed as wages before the pay run went into the books: one cost, once the owner says it is that payment. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { Movement } from "../../../src/modules/accounting/money-repository";
import type { PayRun } from "../../../src/modules/payroll/repository";
import type { WageLine } from "../../../src/modules/payroll/wage-payments";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";
import { balancesOf, importLines, movementsOf, wholeBooks } from "../../helpers/whole-books";

const SUMMARY = "employee,gross,itis,primary,secondary,net\nMaria Example,2000.00,300.00,120.00,130.00,1580.00\n";

describe.each(["memory", "postgres"] as AcceptanceMode[])("a pay run whose wages the bank already paid (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let lines: Record<string, Movement>;
  let employeeId: string;
  let restoreDate: () => void;
  const BANK = 500000 - 158000 - 121000;

  beforeEach(async () => {
    restoreDate = pinDate("2026-12-31T10:00:00.000Z");
    w = await createWorld(mode, "wages");
    books = await openBooks(w, "E");
    lines = await importLines(w, books, [["2026-12-01", "TAKINGS", "5000.00"], ["2026-12-20", "WAGES M EXAMPLE", "-1580.00"], ["2026-12-20", "WAGES J SMITH", "-1210.00"]]);
    const file = (name: string, heading: string) => w.ok("PATCH", `${w.base}/statement-imports/tray/${lines[name].id}`, { headingId: books.headings[heading] });
    await file("TAKINGS", "Sales");
    await file("WAGES M EXAMPLE", "Staff costs");
    await file("WAGES J SMITH", "Staff costs");
    employeeId = (await w.ok<{ id: string }>("POST", `${w.base}/payroll/employees`, { fullName: "Maria Example", payBasis: "salary", monthlySalary: "2000.00" })).id;
  }, 120_000);
  afterEach(async () => { restoreDate(); await w.close(); });

  const draft = () => w.ok<PayRun>("POST", `${w.base}/payroll/runs`, { period: "2026-12", runDate: "2026-12-31", lines: [{ employeeId }] });
  const post = (run: PayRun, body: object = {}) => w.call<Omit<PayRun, "lines"> & { error?: { code: string }; lines?: WageLine[] }>("POST", `${w.base}/payroll/runs/${run.id}/post`, body);

  it("asks first, joins the line the owner says, and lets it go when the run is cancelled", async () => {
    const before = await balancesOf(w);
    const { profit } = await wholeBooks(w, books, BANK);
    const run = await draft();
    const asked = await post(run);
    expect(asked.status).toBe(409);
    expect(asked.body.error?.code).toBe("WAGES_ALREADY_PAID");
    expect(asked.body.lines?.map((line) => [line.narrative, line.amount]).sort()).toEqual([["WAGES J SMITH", "-1210.00"], ["WAGES M EXAMPLE", "-1580.00"]]);
    // Nothing went in while it was not said.
    expect(await balancesOf(w)).toEqual(before);

    const done = await post(run, { paidBy: [lines["WAGES M EXAMPLE"].id] });
    expect(done.status, done.text).toBe(200);
    // The wages of the run, and those of the person who is not in it.
    const after = await balancesOf(w);
    const joined = Math.min(158000, run.netPence);
    expect(after["expense.wages"]).toBe(run.grossPence + 121000 + (158000 - joined));
    expect(after.wages_payable ?? 0).toBe(joined - run.netPence);
    expect((await wholeBooks(w, books, BANK)).profit).toBe(profit + joined - run.grossPence - run.secondaryPence);
    expect(await movementsOf(w, books)).toHaveLength(3);
    // Saying it again changes nothing.
    expect((await post(run, { paidBy: [lines["WAGES M EXAMPLE"].id] })).status).toBe(200);
    expect(await balancesOf(w)).toEqual(after);

    await w.ok("POST", `${w.base}/payroll/runs/${run.id}/void`, {});
    expect(await balancesOf(w)).toEqual(before);
    await wholeBooks(w, books, BANK);
  }, 120_000);

  it("adds the run as before when the owner says none of them is, and refuses a line that is not one of them", async () => {
    const run = await draft();
    expect((await post(run, { paidBy: [lines.TAKINGS.id] })).status).toBe(400);
    expect((await post(run, { paidBy: [] })).status).toBe(200);
    expect((await balancesOf(w))["expense.wages"]).toBe(run.grossPence + 158000 + 121000);
  }, 120_000);

  it("leaves an imported summary waiting for the same answer", async () => {
    const run = await w.ok<PayRun>("POST", `${w.base}/payroll/imports`, { period: "2026-12", runDate: "2026-12-31", csv: SUMMARY });
    expect(run.status).toBe("draft");
    expect((await post(run, { paidBy: [lines["WAGES M EXAMPLE"].id] })).body.status).toBe("posted");
    expect((await balancesOf(w))["expense.wages"]).toBe(200000 + 121000);
    await wholeBooks(w, books, BANK);
  }, 120_000);
});
