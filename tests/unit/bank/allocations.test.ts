import { afterAll, beforeAll, afterEach, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { deleteStatementMovement } from "../../../src/modules/accounting/statement-import-service";
import { closeFinancialYear, createFinancialYear } from "../../../src/modules/accounting/money-service";
import { createAllocationHandlers, createAllocationReader, createAllocationWriter, outstandingAt, releaseMovementAllocations } from "../../../src/modules/bank/allocations";
import { overrideEventHandlers, type DomainEvent } from "../../../src/modules/registry/contract";
import { createBankWorld, fakeSource, importLine, type BankMode, type BankWorld, type FakeSource } from "../../helpers/bank/world";

// Synthetic open items: invented suppliers and amounts.
const item = (id: string, outstandingPence: number, contactName = "Harbour Timber Ltd") => ({ source: "purchase_invoice", id, account: "trade_creditors", contactName, date: "2026-12-01", reference: `INV-${id}`, outstandingPence });

describe.each<BankMode>(["memory", "postgres"])("allocations (%s)", (mode) => {
  let database: Awaited<ReturnType<typeof createTestDatabase>> | undefined;
  const events: DomainEvent[] = [];
  beforeAll(async () => {
    if (mode === "postgres") database = await createTestDatabase();
  }, 60_000);
  afterAll(async () => {
    await database?.close();
  });
  afterEach(() => overrideEventHandlers(null));

  async function setup(items = [item("a", -12000), item("b", -8000)]) {
    events.length = 0;
    overrideEventHandlers([async (event) => void events.push(event)]);
    const w: BankWorld = await createBankWorld(mode, database);
    const source: FakeSource = fakeSource("purchase_invoice", items);
    const sources = () => [source];
    const deps = { money: w.dependencies.money!, ledger: w.ledger, tenancy: w.tenancy, sources };
    return { w, source, writer: createAllocationWriter(w.bank, deps), reader: createAllocationReader(w.bank, w.dependencies.money), deps: { ...deps, bank: w.bank } };
  }

  it("settles two invoices of 12000 and 8000 with one line of -20000", async () => {
    const { w, source, writer, reader } = await setup();
    const line = await importLine(w, "2026-12-02", "Harbour Timber", "-200.00");
    const saved = await writer.allocate(w.businessId, line.id, [{ source: "purchase_invoice", itemId: "a", amountPence: 12000 }, { source: "purchase_invoice", itemId: "b", amountPence: 8000 }], w.actorId);
    expect(saved.map((entry) => [entry.itemId, entry.amountPence, entry.account])).toEqual([["a", -12000, "trade_creditors"], ["b", -8000, "trade_creditors"]]);
    expect(source.settledCalls).toEqual([{ itemId: "a", allocatedPence: 12000, date: "2026-12-02" }, { itemId: "b", allocatedPence: 8000, date: "2026-12-02" }]);
    expect((await reader.forMovement(w.businessId, line.id)).map((entry) => entry.amountPence)).toEqual([-12000, -8000]);
    expect(events).toContainEqual({ kind: "movement_allocated", businessId: w.businessId, movementId: line.id });
  });

  it("keeps an invoice of 10000 paid in two parts across the year end owing 4000 at 2026-12-31 and nothing after (Review Focus 5)", async () => {
    const { w, source, writer, reader } = await setup([item("c", -10000)]);
    const first = await importLine(w, "2026-12-20", "Harbour Timber part one", "-60.00");
    await writer.allocate(w.businessId, first.id, [{ source: "purchase_invoice", itemId: "c", amountPence: -6000 }], w.actorId);
    await closeFinancialYear(w.businessId, w.yearId, w.identity, w.dependencies);
    await createFinancialYear(w.businessId, { startDate: "2027-01-01", endDate: "2027-12-31" }, w.identity, w.dependencies);
    source.items = [item("c", -4000)];
    const second = await importLine(w, "2027-01-10", "Harbour Timber part two", "-40.00");
    await writer.allocate(w.businessId, second.id, [{ source: "purchase_invoice", itemId: "c", amountPence: -4000 }], w.actorId);

    const allocations = await reader.forItem(w.businessId, "purchase_invoice", "c");
    expect(allocations.map((entry) => [entry.date, entry.amountPence])).toEqual([["2026-12-20", -6000], ["2027-01-10", -4000]]);
    expect(outstandingAt(-10000, allocations, "2026-12-31")).toBe(-4000);
    expect(outstandingAt(-10000, allocations, "2027-01-10")).toBe(0);
    expect(source.settledCalls.map((call) => call.allocatedPence)).toEqual([6000, 10000]);
  });

  it("stores one row when the same part is allocated twice and removes it when the amount is 0", async () => {
    const { w, source, writer, reader } = await setup([item("d", -5000)]);
    const line = await importLine(w, "2026-03-02", "Harbour Timber", "-50.00");
    await writer.allocate(w.businessId, line.id, [{ source: "purchase_invoice", itemId: "d", amountPence: 3000 }], w.actorId);
    await writer.allocate(w.businessId, line.id, [{ source: "purchase_invoice", itemId: "d", amountPence: 5000 }], w.actorId);
    expect((await reader.forMovement(w.businessId, line.id)).map((entry) => entry.amountPence)).toEqual([-5000]);
    await writer.allocate(w.businessId, line.id, [{ source: "purchase_invoice", itemId: "d", amountPence: 0 }], w.actorId);
    expect(await reader.forMovement(w.businessId, line.id)).toEqual([]);
    expect(source.settledCalls.at(-1)).toMatchObject({ itemId: "d", allocatedPence: 0 });
  });

  it("refuses an allocation that is too large, the wrong way round, for an unknown item or source, or in a locked period", async () => {
    const { w, writer } = await setup([item("e", -5000), { ...item("f", 5000), id: "f" }]);
    const line = await importLine(w, "2026-04-02", "Harbour Timber", "-50.00");
    const part = (itemId: string, amountPence: number, source = "purchase_invoice") => writer.allocate(w.businessId, line.id, [{ source, itemId, amountPence }], w.actorId);
    await expect(part("e", 5001)).rejects.toMatchObject({ code: "OVER_ALLOCATED" });
    await expect(part("f", 5000)).rejects.toMatchObject({ code: "WRONG_DIRECTION" });
    await expect(part("zzz", 100)).rejects.toMatchObject({ code: "ITEM_NOT_FOUND" });
    await expect(part("e", 100, "nowhere")).rejects.toMatchObject({ code: "UNKNOWN_SOURCE" });
    await w.ledger.lock(w.businessId, { from: "2026-04-01", to: "2026-04-30", kind: "month", reason: "April filed" }, w.actorId);
    await expect(part("e", 100)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
  });

  it("gives an item back when its line is deleted: the source hears the smaller total", async () => {
    const { w, source, writer, reader, deps } = await setup([item("g", -3000)]);
    const line = await importLine(w, "2026-05-02", "Harbour Timber", "-30.00");
    await writer.allocate(w.businessId, line.id, [{ source: "purchase_invoice", itemId: "g", amountPence: 3000 }], w.actorId);
    await deleteStatementMovement(w.businessId, line.id, w.identity, w.dependencies);
    expect(await reader.forItem(w.businessId, "purchase_invoice", "g")).toEqual([]);
    await createAllocationHandlers(() => deps)({ kind: "movement_deleted", businessId: w.businessId, movementId: line.id }, w.actorId);
    expect(source.settledCalls.at(-1)).toMatchObject({ itemId: "g", allocatedPence: 0 });
    expect(await releaseMovementAllocations(w.businessId, line.id, w.actorId, deps)).toBe(0);
  });

  it("keys an allocation by the source kind and the id the invoice is posted under, so forItem finds it (GST cash scheme)", async () => {
    const sale = { contactId: "contact-quay", source: "sales_invoice", id: "sale-17", account: "trade_debtors", contactName: "Quay Cafe", date: "2026-06-01", reference: "S-17", outstandingPence: 12000 };
    const { w, reader } = await setup([item("p-9", -3000)]);
    const sales = fakeSource("sales_invoice", [sale]);
    const both = createAllocationWriter(w.bank, { money: w.dependencies.money!, ledger: w.ledger, tenancy: w.tenancy, sources: () => [fakeSource("purchase_invoice", [item("p-9", -3000)]), sales] });
    const takings = await importLine(w, "2026-06-03", "Quay Cafe", "120.00");
    await both.allocate(w.businessId, takings.id, [{ source: "sales_invoice", itemId: "sale-17", amountPence: 12000 }], w.actorId);
    expect((await reader.forItem(w.businessId, "sales_invoice", "sale-17")).map((entry) => [entry.source, entry.itemId, entry.amountPence, entry.date])).toEqual([["sales_invoice", "sale-17", 12000, "2026-06-03"]]);
    // The item's contact travels with the allocation, so the posting can put it on the debtors or creditors line.
    expect((await reader.forItem(w.businessId, "sales_invoice", "sale-17"))[0]).toMatchObject({ contactId: "contact-quay" });
    expect(await reader.forItem(w.businessId, "purchase_invoice", "sale-17")).toEqual([]);
  });
});
