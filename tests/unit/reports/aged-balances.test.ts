import { describe, expect, it } from "vitest";

import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { agedBalances } from "../../../src/modules/reports/aged-balances";
import { drillDown } from "../../../src/modules/reports/ledger-read";
import { BANK, BUSINESS, credit, debit, post, reportDeps } from "./books";

const invoice = (ledger: ReturnType<typeof createMemoryLedgerStore>, date: string, pence: number, contactId: string, sourceId: string) =>
  post(ledger, date, [debit("expense.motor_fuel", pence), credit("trade_creditors", pence, { contactId })], { sourceKind: "purchase_invoice", sourceId, narrative: `Invoice ${sourceId}` });
const payment = (ledger: ReturnType<typeof createMemoryLedgerStore>, date: string, pence: number, contactId: string) =>
  post(ledger, date, [debit("trade_creditors", pence, { contactId }), credit(BANK, pence)], { sourceKind: "movement" });

describe("aged balances", () => {
  it("puts an open supplier item dated 45 days before the report date in the 31 to 60 days column", async () => {
    const ledger = createMemoryLedgerStore();
    await invoice(ledger, "2026-11-16", 12_000, "supplier-a", "inv-a"); // 45 days before 2026-12-31
    const aged = await agedBalances(BUSINESS, "2026-12-31", "suppliers", reportDeps(ledger));
    expect(aged.contacts).toHaveLength(1);
    expect(aged.contacts[0].buckets.d31_60.pence).toBe(12_000);
    expect(aged.contacts[0].buckets.current.pence).toBe(0);
    expect(aged.contacts[0].total.pence).toBe(12_000);
    expect(aged.totals.buckets.d31_60.pence).toBe(12_000);
  });

  it("settles a contact's oldest invoices first and keeps the rest in their own age column", async () => {
    const ledger = createMemoryLedgerStore();
    await invoice(ledger, "2026-08-01", 10_000, "supplier-a", "old"); // 152 days
    await invoice(ledger, "2026-10-20", 30_000, "supplier-a", "mid"); // 72 days
    await invoice(ledger, "2026-12-20", 5_000, "supplier-a", "new"); // 11 days
    await invoice(ledger, "2026-12-01", 7_000, "supplier-b", "other");
    await payment(ledger, "2026-12-10", 15_000, "supplier-a"); // clears old, takes 5000 of mid
    const aged = await agedBalances(BUSINESS, "2026-12-31", "suppliers", reportDeps(ledger));
    const a = aged.contacts.find((contact) => contact.contactId === "supplier-a")!;
    expect(a.buckets.over_90.pence).toBe(0);
    expect(a.buckets.d61_90.pence).toBe(25_000);
    expect(a.buckets.current.pence).toBe(5_000);
    expect(a.total.pence).toBe(30_000);
    expect(aged.contacts.find((contact) => contact.contactId === "supplier-b")!.buckets.current.pence).toBe(7_000);
    expect(aged.totals.total.pence).toBe(37_000);
  });

  it("keeps age columns and unallocated credit adding up to the ledger balance", async () => {
    const ledger = createMemoryLedgerStore();
    await payment(ledger, "2026-06-01", 4_000, "supplier-a"); // paid ahead of the invoice
    await invoice(ledger, "2026-07-01", 10_000, "supplier-a", "i1");
    await payment(ledger, "2026-12-01", 9_000, "supplier-b"); // nothing to settle: a credit on account
    const aged = await agedBalances(BUSINESS, "2026-12-31", "suppliers", reportDeps(ledger));
    for (const contact of [...aged.contacts, aged.totals]) {
      const columns = Object.values(contact.buckets).reduce((sum, figure) => sum + figure.pence, 0);
      expect(columns + contact.unallocated.pence).toBe(contact.total.pence);
    }
    const b = aged.contacts.find((contact) => contact.contactId === "supplier-b")!;
    expect(b.unallocated.pence).toBe(-9_000);
    expect(aged.totals.total.pence).toBe(6_000 - 9_000);
  });

  it("lets a voided invoice cancel itself, not an older one", async () => {
    const ledger = createMemoryLedgerStore();
    await invoice(ledger, "2026-09-01", 10_000, "supplier-a", "keep");
    await invoice(ledger, "2026-12-01", 3_000, "supplier-a", "wrong");
    await ledger.voidSource(BUSINESS, "purchase_invoice", "wrong", "2026-12-05");
    const aged = await agedBalances(BUSINESS, "2026-12-31", "suppliers", reportDeps(ledger));
    expect(aged.contacts[0].buckets.over_90.pence).toBe(10_000);
    expect(aged.contacts[0].total.pence).toBe(10_000);
  });

  it("ages what customers owe from the debtors account", async () => {
    const ledger = createMemoryLedgerStore();
    await post(ledger, "2026-10-02", [debit("trade_debtors", 50_000, { contactId: "customer-a" }), credit("income.sales", 50_000)], { sourceKind: "sales_invoice", sourceId: "s1" });
    const aged = await agedBalances(BUSINESS, "2026-12-31", "customers", reportDeps(ledger));
    expect(aged.contacts[0].buckets.d61_90.pence).toBe(50_000);
    expect(aged.contacts[0].total.pence).toBe(50_000);
  });

  it("opens the entries behind each contact's total and names contacts from the contact records", async () => {
    const ledger = createMemoryLedgerStore();
    await invoice(ledger, "2026-10-02", 10_000, "supplier-a", "i1");
    await payment(ledger, "2026-10-15", 4_000, "supplier-a");
    const deps = reportDeps(ledger, { contactNames: async () => new Map([["supplier-a", "Harbour Fuels"]]) });
    const aged = await agedBalances(BUSINESS, "2026-12-31", "suppliers", deps);
    expect(aged.contacts[0].name).toBe("Harbour Fuels");
    const opened = await drillDown(BUSINESS, aged.contacts[0].total.drill, deps);
    expect(opened.entries.map((entry) => entry.id).sort()).toEqual([...aged.contacts[0].total.entryIds].sort());
    expect(opened.totalPence).toBe(6_000);
    expect(aged.contacts[0].buckets.d61_90.entryIds).toHaveLength(1);
  });
});
