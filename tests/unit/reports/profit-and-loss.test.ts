import { describe, expect, it } from "vitest";

import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { drillDown } from "../../../src/modules/reports/ledger-read";
import { profitAndLoss } from "../../../src/modules/reports/profit-and-loss";
import { BANK, BUSINESS, credit, debit, post, reportDeps } from "./books";

async function book() {
  const ledger = createMemoryLedgerStore();
  await post(ledger, "2026-02-10", [debit(BANK, 5_000_000), credit("income.sales", 5_000_000)], { sourceKind: "takings" });
  await post(ledger, "2026-03-05", [debit("cos.purchases", 2_000_000), credit(BANK, 2_000_000)], { sourceKind: "movement", documentId: "doc-1" });
  await post(ledger, "2026-03-20", [debit("expense.motor_fuel", 900_000), credit(BANK, 900_000)], { sourceKind: "movement" });
  await post(ledger, "2026-04-02", [debit("expense.premises", 600_000), credit(BANK, 600_000)], { sourceKind: "movement" });
  return { ledger, deps: reportDeps(ledger) };
}

describe("profit and loss", () => {
  it("shows gross profit 3000000 and net profit 1500000 for sales 5000000, cost of sales 2000000 and expenses 1500000, grouped by report line", async () => {
    const { deps } = await book();
    const report = await profitAndLoss(BUSINESS, { from: "2026-01-01", to: "2026-12-31" }, { comparative: false, monthly: false }, deps);
    expect(report.grossProfit.current.pence).toBe(3_000_000);
    expect(report.netProfit.current.pence).toBe(1_500_000);
    const [income, costOfSales, expenses] = report.sections;
    expect(income.current.pence).toBe(5_000_000);
    expect(costOfSales.current.pence).toBe(2_000_000);
    expect(expenses.current.pence).toBe(1_500_000);
    expect(income.lines.map((line) => [line.key, line.current.pence])).toEqual([["income.turnover", 5_000_000]]);
    expect(costOfSales.lines.map((line) => [line.key, line.current.pence])).toEqual([["cost_of_sales.purchases", 2_000_000]]);
    expect(expenses.lines.map((line) => [line.key, line.current.pence])).toEqual([["expenses.motor", 900_000], ["expenses.premises", 600_000]]);
    expect(expenses.lines[0].accounts.map((account) => account.key)).toEqual(["expense.motor_fuel"]);
  });

  it("adds last year alongside and one column per month on request", async () => {
    const { ledger, deps } = await book();
    await post(ledger, "2025-03-01", [debit(BANK, 1_000_000), credit("income.sales", 1_000_000)], { sourceKind: "takings" });
    const report = await profitAndLoss(BUSINESS, { from: "2026-01-01", to: "2026-04-30" }, { comparative: true, monthly: true }, deps);
    expect(report.comparativeRange).toEqual({ from: "2025-01-01", to: "2025-04-30" });
    expect(report.netProfit.comparative?.pence).toBe(1_000_000);
    expect(report.months).toEqual(["2026-01", "2026-02", "2026-03", "2026-04"]);
    expect(report.netProfit.months?.map((figure) => figure.pence)).toEqual([0, 5_000_000, -2_900_000, -600_000]);
    expect(report.netProfit.months?.reduce((sum, figure) => sum + figure.pence, 0)).toBe(report.netProfit.current.pence);
  });

  it("opens, for every figure, the entries whose lines sum to the figure, and links documents", async () => {
    const { deps } = await book();
    const report = await profitAndLoss(BUSINESS, { from: "2026-01-01", to: "2026-12-31" }, { comparative: false, monthly: false }, deps);
    const figures = [report.netProfit.current, report.grossProfit.current, ...report.sections.flatMap((section) => [section.current, ...section.lines.flatMap((line) => [line.current, ...line.accounts.map((account) => account.current)])])];
    for (const figure of figures) {
      const opened = await drillDown(BUSINESS, figure.drill, deps);
      expect(opened.entries.map((entry) => entry.id).sort()).toEqual([...figure.entryIds].sort());
      expect(opened.totalPence).toBe(figure.pence);
    }
    const purchases = report.sections[1].lines[0].accounts[0].current;
    const opened = await drillDown(BUSINESS, purchases.drill, deps);
    expect(opened.entries).toHaveLength(1);
    expect(opened.entries[0].documentHref).toBe("/api/documents/doc-1/download");
    const fuel = await drillDown(BUSINESS, report.sections[2].lines[0].current.drill, deps);
    expect(fuel.entries[0].documentHref).toBeNull();
  });

  it("nets a corrected entry with its reversal", async () => {
    const { ledger, deps } = await book();
    await post(ledger, "2026-05-01", [debit(BANK, 100_000), credit("income.sales", 100_000)], { sourceKind: "sales_invoice", sourceId: "inv-1" });
    await post(ledger, "2026-05-01", [debit(BANK, 70_000), credit("income.sales", 70_000)], { sourceKind: "sales_invoice", sourceId: "inv-1" });
    const report = await profitAndLoss(BUSINESS, { from: "2026-01-01", to: "2026-12-31" }, { comparative: false, monthly: false }, deps);
    expect(report.sections[0].current.pence).toBe(5_070_000);
  });

  it("rejects a range that runs backwards", async () => {
    const { deps } = await book();
    await expect(profitAndLoss(BUSINESS, { from: "2026-02-01", to: "2026-01-01" }, { comparative: false, monthly: false }, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
  });
});
