import { describe, expect, it } from "vitest";

import { formatPence } from "../../../src/modules/accounting/money";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { agedBalances } from "../../../src/modules/reports/aged-balances";
import { balanceSheet } from "../../../src/modules/reports/balance-sheet";
import { cashByMonth } from "../../../src/modules/reports/cash-by-month";
import { reportToCsv, reportToPdf } from "../../../src/modules/reports/export";
import { gstAccount } from "../../../src/modules/reports/gst-account";
import { profitAndLoss } from "../../../src/modules/reports/profit-and-loss";
import { buildReportView, type ReportData, type ReportView } from "../../../src/modules/reports/view";
import { BANK, BUSINESS, credit, debit, post, reportDeps } from "./books";

async function reports(): Promise<Record<string, ReportData>> {
  const ledger = createMemoryLedgerStore();
  await post(ledger, "2025-03-01", [debit(BANK, 700_000), credit("income.sales", 700_000)], { sourceKind: "takings" });
  await post(ledger, "2026-02-10", [debit(BANK, 5_000_000), credit("income.sales", 5_000_000)], { sourceKind: "takings" });
  await post(ledger, "2026-03-05", [debit("cos.purchases", 2_000_000), credit(BANK, 2_000_000)], { sourceKind: "movement" });
  await post(ledger, "2026-03-20", [debit("expense.motor_fuel", 912_345), debit("gst_control", 45_600), credit("trade_creditors", 957_945, { contactId: "supplier-a" })], { sourceKind: "purchase_invoice", narrative: "Fuel supplier" });
  await post(ledger, "2026-04-02", [debit("trade_debtors", 120_050, { contactId: "customer-a" }), credit("income.sales", 120_050)], { sourceKind: "sales_invoice" });
  const deps = reportDeps(ledger);
  return {
    profitAndLoss: { kind: "profitAndLoss", report: await profitAndLoss(BUSINESS, { from: "2026-01-01", to: "2026-12-31" }, { comparative: true, monthly: true }, deps) },
    balanceSheet: { kind: "balanceSheet", report: await balanceSheet(BUSINESS, "2026-12-31", { comparative: true }, deps) },
    cash: { kind: "cash", report: await cashByMonth(BUSINESS, "year-2026", deps) },
    owed: { kind: "owed", report: await agedBalances(BUSINESS, "2026-12-31", "suppliers", deps) },
    gst: { kind: "gst", report: await gstAccount(BUSINESS, { from: "2026-01-01", to: "2026-12-31" }, deps) },
  };
}

function csvCells(csv: string): string[][] {
  return csv.trim().split("\r\n").map((line) => line.split(","));
}

describe("report downloads", () => {
  it("carry the same figures as the screen, in CSV and in PDF, for every report", async () => {
    const data = await reports();
    for (const [name, report] of Object.entries(data)) {
      const view = buildReportView(report, "en");
      const figures = view.rows.flatMap((row) => row.cells.flatMap((cell) => (cell.figure ? [cell.figure.pence] : [])));
      expect(figures.length, name).toBeGreaterThan(0);

      const csv = reportToCsv(view);
      const table = csvCells(csv).slice(3, 3 + view.rows.length);
      table.forEach((row, index) => {
        const expected = view.rows[index].cells.map((cell) => (cell.figure ? formatPence(cell.figure.pence) : ""));
        expect(row.slice(1), `${name} row ${view.rows[index].label}`).toEqual(expected);
      });

      const text = extractPdfText(await reportToPdf(view, "Prepared"));
      for (const row of view.rows) for (const cell of row.cells) if (cell.text) expect(text, `${name} ${cell.text}`).toContain(cell.text);
      expect(text).toContain(view.title);
    }
  });

  it("a profit known to be short says so in the files", async () => {
    const { profitAndLoss: data } = await reports();
    const view = buildReportView({ ...data, incomplete: { detail: "Something is missing.", es: "Falta algo." } } as ReportData, "es");
    expect(reportToCsv(view)).toContain("Falta algo.");
    expect(extractPdfText(await reportToPdf(view, "Prepared"))).toContain("Falta algo.");
  });

  it("shows the profit and loss figures from the worked example on screen and in the files", async () => {
    const data = await reports();
    const view = buildReportView(data.profitAndLoss, "en");
    const net = view.rows.find((row) => row.label === "Net profit")!;
    // 5,120,050 of sales less 2,000,000 of goods and 912,345 of fuel; the last two columns are the year total and last year.
    expect(net.cells.at(-2)!.text).toBe("£22,077.05");
    expect(reportToCsv(view)).toContain("Net profit,");
    expect(reportToCsv(view)).toContain("22077.05");
  });

  it("uses Spanish labels and amounts with the Spanish locale and English with the English one", async () => {
    const data = await reports();
    const labels = (view: ReportView) => view.rows.map((row) => row.label);
    const spanish = buildReportView(data.profitAndLoss, "es");
    const english = buildReportView(data.profitAndLoss, "en");
    expect(labels(spanish)).toEqual(expect.arrayContaining(["Ingresos", "Ventas", "Coste de ventas", "Beneficio bruto", "Beneficio neto"]));
    expect(labels(english)).toEqual(expect.arrayContaining(["Income", "Sales", "Cost of sales", "Gross profit", "Net profit"]));
    expect(spanish.title).toBe("Pérdidas y ganancias");
    expect(spanish.rows.find((row) => row.label === "Beneficio neto")!.cells.at(-2)!.text).toMatch(/22\.077,05/);
    for (const key of ["balanceSheet", "cash", "owed", "gst"]) {
      const view = buildReportView(data[key], "es");
      expect([view.title, ...view.columns, ...labels(view), ...view.notes].join(" ")).not.toMatch(/Profit|Balance sheet|Money in|Owed|Total owned/);
    }
    const sheet = buildReportView(data.balanceSheet, "es");
    expect(labels(sheet)).toEqual(expect.arrayContaining(["Lo que posee el negocio", "Banco y efectivo"]));
    const aged = buildReportView(data.owed, "es");
    expect(aged.columns).toEqual(["0 a 30 días", "31 a 60 días", "61 a 90 días", "Más de 90 días", "Aún sin asignar", "Total"]);
  });
});
