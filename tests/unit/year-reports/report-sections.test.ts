import { describe, expect, it } from "vitest";

import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { profitAndLoss } from "../../../src/modules/reports/profit-and-loss";
import { buildReportView, type ViewRow } from "../../../src/modules/reports/view";
import { splitSections } from "../../../src/app/(app)/business/[businessId]/reports/sections";
import { BANK, BUSINESS, credit, debit, post, reportDeps } from "../reports/books";

const figures = (rows: ViewRow[]) => rows.flatMap((row) => row.cells.filter((cell) => cell.figure));

describe("splitSections", () => {
  it("splits a profit and loss view into one section per heading, with no heading row left", async () => {
    const ledger = createMemoryLedgerStore();
    await post(ledger, "2026-02-10", [debit(BANK, 5_000_000), credit("income.sales", 5_000_000)], { sourceKind: "takings" });
    await post(ledger, "2026-03-05", [debit("cos.purchases", 2_000_000), credit(BANK, 2_000_000)], { sourceKind: "movement" });
    await post(ledger, "2026-03-20", [debit("expense.motor_fuel", 100_000), credit(BANK, 100_000)], { sourceKind: "movement" });
    const report = await profitAndLoss(BUSINESS, { from: "2026-01-01", to: "2026-12-31" }, { comparative: false, monthly: false }, reportDeps(ledger));
    const view = buildReportView({ kind: "profitAndLoss", report }, "en");

    const sections = splitSections(view.rows);
    expect(sections.map((section) => section.title)).toEqual(["Income", "Cost of sales", "Expenses"]);
    expect(sections.flatMap((section) => section.rows).some((row) => row.kind === "heading")).toBe(false);
    expect(sections[0].rows[0].kind).toBe("line");
    expect(sections[2].rows.at(-1)?.label).toBe("Net profit");
    expect(figures(sections.flatMap((section) => section.rows))).toHaveLength(figures(view.rows).length);
  });

  it("gives one untitled section when the view has no heading, and nothing for no rows", () => {
    const rows: ViewRow[] = [
      { kind: "line", label: "Opening", cells: [{ text: "£1.00" }] },
      { kind: "total", label: "Owed", cells: [{ text: "£2.00" }] },
    ];
    expect(splitSections(rows)).toEqual([{ title: null, rows }]);
    expect(splitSections([])).toEqual([]);
  });

  it("keeps rows that come before the first heading as an untitled section", () => {
    const rows: ViewRow[] = [
      { kind: "line", label: "A", cells: [{ text: "1" }] },
      { kind: "heading", label: "Account two", cells: [{ text: "" }] },
      { kind: "line", label: "B", cells: [{ text: "2" }] },
    ];
    expect(splitSections(rows).map((section) => [section.title, section.rows.map((row) => row.label)])).toEqual([[null, ["A"]], ["Account two", ["B"]]]);
  });
});
