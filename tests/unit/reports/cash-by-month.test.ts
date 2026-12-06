import { describe, expect, it } from "vitest";

import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { cashByMonth } from "../../../src/modules/reports/cash-by-month";
import { drillDown } from "../../../src/modules/reports/ledger-read";
import { BANK, BUSINESS, CASH, credit, debit, post, reportDeps } from "./books";

describe("cash by month", () => {
  it("shows money in, out and closing balance for each account and month of the year", async () => {
    const ledger = createMemoryLedgerStore();
    await post(ledger, "2025-12-31", [debit(BANK, 100_000), credit("owner_capital", 100_000)], { sourceKind: "opening_position" });
    await post(ledger, "2026-01-10", [debit(BANK, 30_000), credit("income.sales", 30_000)], { sourceKind: "takings" });
    await post(ledger, "2026-01-20", [debit("expense.office", 5_000), credit(BANK, 5_000)], { sourceKind: "movement" });
    await post(ledger, "2026-03-01", [debit(CASH, 2_000), credit(BANK, 2_000)], { sourceKind: "transfer" });
    const deps = reportDeps(ledger);
    const report = await cashByMonth(BUSINESS, "year-2026", deps);
    expect(report.accounts.map((account) => account.name)).toEqual(["Main bank", "Till cash"]);
    const bank = report.accounts[0];
    expect(bank.opening.pence).toBe(100_000);
    expect(bank.months).toHaveLength(12);
    expect(bank.months[0]).toMatchObject({ month: "2026-01" });
    expect([bank.months[0].moneyIn.pence, bank.months[0].moneyOut.pence, bank.months[0].closing.pence]).toEqual([30_000, 5_000, 125_000]);
    expect([bank.months[1].moneyIn.pence, bank.months[1].moneyOut.pence, bank.months[1].closing.pence]).toEqual([0, 0, 125_000]);
    expect([bank.months[2].moneyIn.pence, bank.months[2].moneyOut.pence, bank.months[2].closing.pence]).toEqual([0, 2_000, 123_000]);
    expect(report.accounts[1].months[2].moneyIn.pence).toBe(2_000);
    for (const figure of [bank.opening, bank.months[0].moneyIn, bank.months[0].moneyOut, bank.months[11].closing]) {
      const opened = await drillDown(BUSINESS, figure.drill, deps);
      expect(opened.entries.map((entry) => entry.id).sort()).toEqual([...figure.entryIds].sort());
      expect(opened.totalPence).toBe(figure.pence);
    }
  });

  it("refuses a year the business does not have", async () => {
    await expect(cashByMonth(BUSINESS, "year-1999", reportDeps())).rejects.toMatchObject({ code: "YEAR_NOT_FOUND" });
  });
});
