/** How many questions each screen asks the database, and that asking them together answers the same as one by one. Invented data. */
import { and, asc, eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("pg", async () => ({ Pool: (await import("./metered-pool")).MeteredPool }));

import { readOnce } from "../../../src/db/read-once";
import { invoices, journalEntries, journalLines, movements } from "../../../src/db/schema";
import { transactionWithDatabase } from "../../../src/db/transaction-scope";
import { parsePounds } from "../../../src/modules/accounting/money";
import type { InvoiceId } from "../../../src/modules/invoices/ocr-provider";
import { pinDate } from "../../acceptance/harness";
import { SMALL } from "./big-business";
import { drawPage, drawShell, SERVER_PAGES } from "./pages";
import { screens } from "./requests";
import { openScreensWorld, type ScreensWorld } from "./world";

/** With 24 invoices and 72 movements, one question per row goes well past these. A screen that needs more says why here. */
const MOST = 30;
const MOST_OF: Record<string, number> = { "Inicio": 40, "Cierre": 60 };

describe("the screens of a business with two years of papers", () => {
  let restore: () => void;
  let screensWorld: ScreensWorld;
  beforeAll(async () => {
    restore = pinDate("2026-12-20T10:00:00Z");
    screensWorld = await openScreensWorld(SMALL);
  }, 300_000);
  afterAll(async () => { await screensWorld.close(); restore(); });

  it("ask the database a few questions each, whatever the rows", async () => {
    const { world, books, meter } = screensWorld;
    const asked: Record<string, number> = {};
    // The second time: the first visit may write the deadlines and the accounts the business lacked.
    const count = async (name: string, run: () => Promise<unknown>) => { await run(); meter.reset(); await run(); asked[name] = meter.asked.length; };
    await count("layout", drawShell);
    for (const page of SERVER_PAGES) await count(page.name, () => drawPage(page, world.businessId));
    for (const screen of screens(world.base, books)) {
      for (const url of screen.steps.flat()) await count(`${screen.name} ${url.slice(world.base.length)}`, () => world.call("GET", url));
    }
    const over = Object.entries(asked).filter(([name, times]) => times > (Object.entries(MOST_OF).find(([screen]) => name.startsWith(screen))?.[1] ?? MOST));
    expect(over).toEqual([]);
    expect(Object.values(asked).reduce((sum, times) => sum + times, 0)).toBeGreaterThan(100);
  }, 120_000);

  it("get the same rows together as one by one", async () => {
    const { world: { persistence, businessId } } = screensWorld;
    const { moneyRepository: money, bankRepository: bank, headingRepository: headings, purchasesRepository: purchases, invoiceCodingRepository: codings, database } = persistence;
    const [line] = await database!.select().from(movements).where(and(eq(movements.businessId, businessId), eq(movements.origin, "statement"))).limit(1);
    // One deleted line, which only `findMovement` still gives.
    await database!.update(movements).set({ deletedAt: new Date() }).where(eq(movements.id, line.id));
    const everyInvoice = await database!.select().from(invoices).where(eq(invoices.businessId, businessId));
    expect(everyInvoice.some((invoice) => invoice.voidedAt)).toBe(true);
    expect(everyInvoice.some((invoice) => invoice.currencyId !== null)).toBe(true);
    const allocations = await bank.listAllocations(businessId);
    expect(allocations.length).toBeGreaterThan(0);
    const ask = async () => {
      const years = await money.listYears(businessId);
      const accounts = await money.listAccounts(businessId);
      const listed = await Promise.all(years.flatMap((year) => [money.listMovements(businessId, year.id), ...accounts.map((account) => money.listMovements(businessId, year.id, account.id))]));
      const ids = [...listed.flat().map((movement) => movement.id), line.id, "nobody"];
      return {
        listed,
        found: await Promise.all(ids.map((id) => money.findMovement(id, businessId))),
        ofMovements: await Promise.all(ids.map((id) => bank.listAllocationsForMovement(businessId, id))),
        ofItems: await Promise.all([...allocations.map((row) => row.itemId), "nobody"].map((id) => bank.listAllocationsForItem(businessId, "purchase_invoice", id))),
        headings: await Promise.all([...(await headings.listByBusinessId(businessId)).map((heading) => heading.id), "nobody"].map((id) => headings.findById(id, businessId))),
        contacts: await Promise.all([...(await purchases.listContacts(businessId)).map((contact) => contact.id), "nobody"].map((id) => purchases.findContactById(businessId, id))),
        codings: await Promise.all(everyInvoice.map((invoice) => codings.list(businessId, invoice.id as InvoiceId))),
        learned: await Promise.all(everyInvoice.map((invoice) => codings.findSupplierHeading(businessId, (invoice.supplier ?? "").trim().toLowerCase(), invoice.id as InvoiceId))),
      };
    };
    const oneByOne = await ask();
    expect(oneByOne.learned.some((heading) => heading !== null)).toBe(true);
    expect(await readOnce(ask)).toEqual(oneByOne);
    // In a transaction nothing is shared: it reads what it has just written.
    await readOnce(async () => {
      await ask();
      await transactionWithDatabase(database!, async () => {
        const before = (await money.findMovement(line.id, businessId))!;
        await money.updateMovement({ ...before, narrative: "CHANGED INSIDE" }, businessId);
        expect((await money.findMovement(line.id, businessId))!.narrative).toBe("CHANGED INSIDE");
      });
      expect((await money.findMovement(line.id, businessId))!.narrative).toBe("CHANGED INSIDE");
    });
  }, 120_000);

  it("read the books in one question as the two of before did", async () => {
    const { world: { persistence, businessId } } = screensWorld;
    const { ledgerStore: ledger, database } = persistence;
    const all = await ledger.listEntries(businessId, {});
    expect(all.some((entry) => entry.reversesEntryId !== null)).toBe(true);
    const rows = await database!.select().from(journalEntries).where(eq(journalEntries.businessId, businessId));
    const lines = await database!.select().from(journalLines).where(and(eq(journalLines.businessId, businessId), inArray(journalLines.entryId, rows.map((row) => row.id)))).orderBy(asc(journalLines.lineNo));
    expect(all).toHaveLength(rows.length);
    const order = (entry: (typeof all)[number]) => [entry.date, entry.createdAt, String(entry.version).padStart(6, "0"), entry.reversesEntryId === null ? "1" : "0", entry.id].join("|");
    expect(all.map(order)).toEqual(all.map(order).sort());
    for (const entry of all) {
      const own = lines.filter((row) => row.entryId === entry.id);
      expect(entry.lines.map((item) => [item.account, item.debitPence, item.creditPence, item.contactId ?? null, item.gstTreatment ?? null])).toEqual(own.map((row) => [row.accountKey, parsePounds(row.debit), parsePounds(row.credit), row.contactId, row.gstTreatment]));
    }
    const account = all.at(-1)!.lines[0].account;
    const filters = [{ from: "2025-02-01", to: "2026-03-31" }, { sourceKind: "purchase_invoice" as const }, { sourceKind: all[0].sourceKind, sourceId: all[0].sourceId }, { account, to: "2026-06-30" }];
    for (const filter of filters) {
      const expected = all.filter((entry) => (!filter.from || entry.date >= filter.from) && (!filter.to || entry.date <= filter.to) && (!filter.sourceKind || entry.sourceKind === filter.sourceKind)
        && (!filter.sourceId || entry.sourceId === filter.sourceId) && (!filter.account || entry.lines.some((item) => item.account === filter.account)));
      expect(expected.length).toBeGreaterThan(0);
      expect(await ledger.listEntries(businessId, filter)).toEqual(expected);
    }
    const sums = new Map<string, number>();
    for (const item of all.flatMap((entry) => entry.lines)) sums.set(item.account, (sums.get(item.account) ?? 0) + item.debitPence - item.creditPence);
    expect(new Map([...await ledger.balances(businessId, { to: "2099-12-31" })].sort())).toEqual(new Map([...sums].sort()));
  }, 60_000);

  it("keep the deadlines as they were, writing only what changed", async () => {
    const { world: { persistence, businessId }, meter } = screensWorld;
    const { profileRepository: profile } = persistence;
    const spec = { kind: "invented_return", frequency: "annual" as never, periodKey: "2031", periodStart: "2031-01-01", periodEnd: "2031-12-31", dueDate: "2032-01-31" };
    const range = { from: "2031-01-01", to: "2032-12-31" };
    const mine = async () => (await profile.listPeriods(businessId, range)).filter((period) => period.kind === spec.kind);
    await profile.syncPeriods(businessId, [spec]);
    const [first] = await mine();
    expect(first).toMatchObject({ periodKey: "2031", dueDate: "2032-01-31", status: "not_started" });
    meter.reset();
    await profile.syncPeriods(businessId, [spec]);
    expect(meter.asked).toHaveLength(1);
    expect(await mine()).toEqual([first]);
    await profile.syncPeriods(businessId, [{ ...spec, dueDate: "2032-02-28" }]);
    expect((await mine()).map((period) => [period.id, period.dueDate])).toEqual([[first.id, "2032-02-28"]]);
    await profile.updatePeriod(businessId, first.id, { status: "filed" });
    await profile.syncPeriods(businessId, [spec]);
    expect((await mine()).map((period) => [period.dueDate, period.status])).toEqual([["2032-02-28", "filed"]]);
  }, 30_000);
});
