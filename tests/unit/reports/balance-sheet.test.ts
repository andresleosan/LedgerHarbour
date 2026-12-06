import { describe, expect, it } from "vitest";

import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { balanceSheet } from "../../../src/modules/reports/balance-sheet";
import { drillDown } from "../../../src/modules/reports/ledger-read";
import { BANK, BUSINESS, credit, debit, post, reportDeps } from "./books";

async function twoYears() {
  const ledger = createMemoryLedgerStore();
  // Opening position, 2025-01-01: bank 100000 funded by the owner.
  await post(ledger, "2024-12-31", [debit(BANK, 100_000), credit("owner_capital", 100_000)], { sourceKind: "opening_position" });
  await post(ledger, "2025-03-01", [debit(BANK, 400_000), credit("income.sales", 400_000)], { sourceKind: "takings" });
  await post(ledger, "2025-06-01", [debit("expense.motor_fuel", 50_000), credit("trade_creditors", 50_000, { contactId: "supplier-1" })], { sourceKind: "purchase_invoice" });
  await post(ledger, "2025-09-01", [debit("fixed_assets", 120_000), credit(BANK, 120_000)], { sourceKind: "movement" });
  await post(ledger, "2026-02-01", [debit(BANK, 300_000), credit("income.sales", 300_000)], { sourceKind: "takings" });
  await post(ledger, "2026-03-01", [debit("owner_drawings", 80_000), credit(BANK, 80_000)], { sourceKind: "movement" });
  await post(ledger, "2026-04-01", [debit("expense.premises", 60_000), credit(BANK, 60_000)], { sourceKind: "movement" });
  return reportDeps(ledger);
}

describe("balance sheet", () => {
  it("balances at the year end and its comparative column equals last year's closing figures", async () => {
    const deps = await twoYears();
    const sheet = await balanceSheet(BUSINESS, "2026-12-31", { comparative: true }, deps);
    expect(sheet.check).toMatchObject({ balances: true, differencePence: 0, comparativeBalances: true, comparativeDifferencePence: 0 });
    expect(sheet.yearStart).toBe("2026-01-01");
    const lastYear = await balanceSheet(BUSINESS, "2025-12-31", { comparative: false }, deps);
    expect(lastYear.check.balances).toBe(true);
    // Every line that exists last year has the same figure; a line new this year has nothing to compare.
    for (const section of sheet.sections) {
      expect(section.comparative?.pence).toBe(lastYear.sections.find((candidate) => candidate.key === section.key)!.current.pence);
      for (const line of section.lines) {
        const previous = lastYear.sections.find((candidate) => candidate.key === section.key)!.lines.find((candidate) => candidate.key === line.key);
        expect(line.comparative?.pence).toBe(previous?.current.pence ?? 0);
      }
    }
    expect(sheet.netAssets.comparative?.pence).toBe(lastYear.netAssets.current.pence);
  });

  it("shows assets, liabilities, and equity with the profit split into brought forward and this year", async () => {
    const deps = await twoYears();
    const sheet = await balanceSheet(BUSINESS, "2026-12-31", { comparative: false }, deps);
    const [assets, liabilities, equity] = sheet.sections;
    // bank: 100000 + 400000 - 120000 + 300000 - 80000 - 60000 = 540000, fixed 120000
    expect(assets.lines.map((line) => [line.key, line.current.pence])).toEqual([["assets.fixed", 120_000], ["assets.bank", 540_000]]);
    expect(liabilities.current.pence).toBe(50_000);
    const retained = equity.lines.find((line) => line.key === "equity.retained")!;
    const thisYear = equity.lines.find((line) => line.key === "equity.profit_year")!;
    expect(retained.current.pence).toBe(350_000);
    expect(thisYear.current.pence).toBe(240_000);
    expect(equity.lines.find((line) => line.key === "equity.drawings")!.current.pence).toBe(-80_000);
    expect(equity.current.pence).toBe(100_000 - 80_000 + 350_000 + 240_000);
    expect(sheet.netAssets.current.pence).toBe(660_000 - 50_000);
  });

  it("opens the entries behind every figure and they sum to it", async () => {
    const deps = await twoYears();
    const sheet = await balanceSheet(BUSINESS, "2026-12-31", { comparative: true }, deps);
    const figures = sheet.sections.flatMap((section) => [section.current, section.comparative!, ...section.lines.flatMap((line) => [line.current, line.comparative!, ...line.accounts.flatMap((account) => [account.current, account.comparative!])])]);
    for (const figure of [...figures, sheet.netAssets.current]) {
      const opened = await drillDown(BUSINESS, figure.drill, deps);
      expect(opened.entries.map((entry) => entry.id).sort()).toEqual([...figure.entryIds].sort());
      expect(opened.totalPence).toBe(figure.pence);
    }
  });

  it("uses the profile's year end to find this year's start", async () => {
    const deps = await twoYears();
    deps.profile = { profileAt: async () => ({ ...(await reportDeps().profile.profileAt(BUSINESS, "2026-01-01")), yearEnd: { month: 3, day: 31 } }) };
    const sheet = await balanceSheet(BUSINESS, "2026-12-31", { comparative: false }, deps);
    expect(sheet.yearStart).toBe("2026-04-01");
    expect(sheet.check.balances).toBe(true);
  });
});
