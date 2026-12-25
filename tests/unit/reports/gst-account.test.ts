import { describe, expect, it } from "vitest";

import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { gstAccount } from "../../../src/modules/reports/gst-account";
import { drillDown } from "../../../src/modules/reports/ledger-read";
import { BANK, BUSINESS, credit, debit, post, reportDeps } from "./books";

describe("GST account", () => {
  it("shows charged, reclaimed, paid and owed, and they reconcile with the opening balance", async () => {
    const ledger = createMemoryLedgerStore();
    // Before the period: 2000 charged and not yet paid.
    await post(ledger, "2026-03-15", [debit("trade_debtors", 12_000), credit("income.sales", 10_000), credit("gst_control", 2_000)], { sourceKind: "sales_invoice" });
    // In the period.
    await post(ledger, "2026-04-10", [debit("trade_debtors", 24_000), credit("income.sales", 20_000), credit("gst_control", 4_000)], { sourceKind: "sales_invoice" });
    await post(ledger, "2026-05-02", [debit("trade_debtors", 0 + 1_200), credit("income.sales", 1_000), credit("gst_control", 200)], { sourceKind: "takings" });
    await post(ledger, "2026-05-20", [debit("income.sales", 500), debit("gst_control", 100), credit("trade_debtors", 600)], { sourceKind: "sales_credit_note" });
    await post(ledger, "2026-06-01", [debit("expense.motor_fuel", 5_000), debit("gst_control", 1_000), credit("trade_creditors", 6_000)], { sourceKind: "purchase_invoice" });
    await post(ledger, "2026-06-15", [debit("gst_control", 2_000), credit(BANK, 2_000)], { sourceKind: "movement", narrative: "GST paid" });
    await post(ledger, "2026-06-20", [debit("gst_control", 50), credit("suspense", 50)], { sourceKind: "gst_correction" });
    await post(ledger, "2026-06-25", [debit("expense.office", 400), debit("gst_control", 80), credit(BANK, 480)], { sourceKind: "movement", narrative: "Cash purchase" });
    const deps = reportDeps(ledger);
    const report = await gstAccount(BUSINESS, { from: "2026-04-01", to: "2026-06-30" }, deps);
    expect(report.opening.pence).toBe(2_000);
    expect(report.charged.pence).toBe(4_000 + 200 - 100);
    expect(report.reclaimed.pence).toBe(1_000 + 80);
    expect(report.paid.pence).toBe(2_000);
    expect(report.adjustments.pence).toBe(-50);
    expect(report.owed.pence).toBe(2_000 + 4_100 - 1_080 - 2_000 - 50);
    expect(report.owed.pence).toBe(report.opening.pence + report.charged.pence - report.reclaimed.pence - report.paid.pence + report.adjustments.pence);
    for (const figure of [report.opening, report.charged, report.reclaimed, report.paid, report.adjustments, report.owed]) {
      const opened = await drillDown(BUSINESS, figure.drill, deps);
      expect(opened.entries.map((entry) => entry.id).sort()).toEqual([...figure.entryIds].sort());
      expect(opened.totalPence).toBe(figure.pence);
    }
  });

  it("leaves out what was taken back, and shows it in the quarter it was taken back in when that is another one", async () => {
    const ledger = createMemoryLedgerStore();
    const line = (sourceId: string, date: string, pence: number) => post(ledger, date, pence < 0
      ? [debit("expense.office", -pence * 20), debit("gst_control", -pence), credit(BANK, -pence * 21)]
      : [debit(BANK, pence * 21), credit("income.sales", pence * 20), credit("gst_control", pence)], { sourceKind: "movement", sourceId });
    await line("sale", "2026-04-10", 300);
    await line("sale", "2026-04-10", 300); // entered again: the first one is taken back
    await line("twice", "2026-05-10", -80);
    await line("twice", "2026-05-10", -80);
    await line("late", "2026-06-10", -70);
    const q2 = { from: "2026-04-01", to: "2026-06-30" };
    await ledger.lock(BUSINESS, { ...q2, kind: "gst_period", reason: "filed" }, "user-1" as never);
    await ledger.voidSource(BUSINESS, "movement", "late", "2026-07-05");
    const deps = reportDeps(ledger);
    const figures = async (range: { from: string; to: string }) => { const { charged, reclaimed, owed } = await gstAccount(BUSINESS, range, deps); return [charged.pence, reclaimed.pence, owed.pence]; };
    expect(await figures(q2)).toEqual([300, 150, 150]);
    expect(await figures({ from: "2026-07-01", to: "2026-09-30" })).toEqual([0, -70, 220]);
    expect((await gstAccount(BUSINESS, q2, deps)).charged.entryIds).toHaveLength(1);
  });

  it("is empty for a business that never charged GST", async () => {
    const report = await gstAccount(BUSINESS, { from: "2026-01-01", to: "2026-03-31" }, reportDeps());
    expect([report.opening, report.charged, report.reclaimed, report.paid, report.adjustments, report.owed].map((figure) => figure.pence)).toEqual([0, 0, 0, 0, 0, 0]);
  });
});
