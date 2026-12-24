import { describe, expect, it } from "vitest";

import { isBankStatementPdf, looksLikeBankStatement, pdfTextLayer } from "../../../src/modules/documents/statement-detect";
import { renderPdf } from "../../../src/modules/pdf/render";

// Invented bank, payees and amounts.
const rows = ["02/11/2026 Example Cafe 3.20 1,246.80", "03/11/2026 Sample Garage 45.00 1,201.80", "05/11/2026 Card sales 210.00 1,411.80", "09/11/2026 Rent 650.00 761.80", "12/11/2026 Fee 9.50 752.30"];
const english = ["Example Bank", "Your statement", "Statement period 1 Nov 2026 to 30 Nov 2026", "Date Description Paid out Paid in Balance", "Opening balance 1,250.00", ...rows, "Closing balance 752.30"].join("\n");

describe("telling a bank statement from an invoice", () => {
  it("knows a statement in English and in Spanish, also from the PDF itself", async () => {
    expect(looksLikeBankStatement(english)).toBe(true);
    expect(looksLikeBankStatement(["Banco Ejemplo", "Extracto de cuenta", "Fecha Concepto Cargos Abonos Saldo", "Saldo anterior 1.250,00", ...rows, "Saldo final 752,30"].join("\n"))).toBe(true);
    const data = await renderPdf({ title: "Your statement", blocks: english.split("\n").map((text) => ({ type: "paragraph" as const, text })) });
    expect(await isBankStatementPdf({ originalMimeType: "application/pdf", data })).toBe(true);
  });

  it("reads it as an invoice when in doubt", async () => {
    expect(looksLikeBankStatement(`${english}\nInvoice number 12\nAmount due 9.00`)).toBe(false);
    expect(looksLikeBankStatement(["Example Stationery Ltd", "Invoice no. 12", "14/03/2026", "Paper 80.00", "Total 84.00", "Current account 00000000, sort code 00-00-00"].join("\n"))).toBe(false);
    expect(looksLikeBankStatement("Opening balance 1,250.00\nPaid in\nPaid out\n02/11/2026 3.20")).toBe(false);
    expect(await isBankStatementPdf({ originalMimeType: "application/pdf", data: Buffer.from("%PDF-1.7\nnothing\n%%EOF") })).toBe(false);
  });

  it("answers in a moment whatever a crafted file repeats, so one upload cannot hold the server", async () => {
    const size = 4 * 1024 * 1024;
    const filled = (piece: string, end = "") => Buffer.from(`%PDF-1.4\n${piece.repeat(Math.floor(size / piece.length))}${end}\n%%EOF`, "latin1");
    const files = [filled("stream\n", "endstream"), filled("stream\nendstream\n"), filled("BT\n"), filled("BT\n\nET\n"), filled("[", "\nET").fill("BT\n", 9, 12), filled("(", "\nET").fill("BT\n", 9, 12), filled("[]", "\nET").fill("BT\n", 9, 12)];
    for (const file of files) {
      const from = performance.now();
      await pdfTextLayer(file);
      // Before, 400 KB of the first ones took 4 s and grew with the square of the size.
      expect(performance.now() - from).toBeLessThan(5_000);
    }
    const from = performance.now();
    expect(looksLikeBankStatement(`bank statement opening balance ${"111 ".repeat(500_000)}`)).toBe(false);
    expect(performance.now() - from).toBeLessThan(1_000);
  }, 60_000);
});
