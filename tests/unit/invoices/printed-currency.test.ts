import { describe, expect, it } from "vitest";

import { readingShowsForeignCurrency, textShowsForeignCurrency } from "../../../src/modules/invoices/printed-currency";

// LH-082: a paper read with no currency. Invented papers only.
describe("the currency a paper shows when none was read", () => {
  it.each([
    "Total 1 200,00 CZK", "TOTAL   EUR   45.00", "Subtotal TRY 100.00\nTotal TRY 120.00", "Amount (MXN)\nPaper 10.00", "Currency: BRL", "Taxi 12,50 €", "$45.00", "US$ 45", "¥1200",
    "Celkem 250,00 Kč", "Razem 99,00 zł", "Sum kr 120.00", "Moneda: PEN",
  ])("sees another currency in %j", (text) => expect(textShowsForeignCurrency(text)).toBe(true));

  it.each([
    "Coffee 3.20\nTotal 3.20\nCASH 5.00\nCHANGE 1.80", "Total £45.00", "Total GBP 45.00", "CAD drawings 120.00", "BLACK PEN 1.20", "TRY 2 GET 1", "ALL ITEMS 12.00", "VAT A 20.00% 4.00",
    "Euro cylinder 24.00", "We take USD and EUR cards", "Total 12.00 A", "10 ft x 2.50 board",
  ])("leaves alone %j", (text) => expect(textShowsForeignCurrency(text)).toBe(false));

  const fields = { supplier: "Invented", invoiceNumber: null, invoiceDate: null, dueDate: null, subtotal: null, taxAmount: null, total: "45.00", currencyReference: null };
  it("sees it in what the reader copied, and takes a pound sign or a bare figure for none", () => {
    for (const changes of [{ currencyReference: "Kč" }, { currencyReference: "$45.00" }, { total: "€45.00" }, { total: "45.00 CZK" }]) expect(readingShowsForeignCurrency({ fields: { ...fields, ...changes }, lines: [] })).toBe(true);
    for (const changes of [{}, { currencyReference: "£45.00" }, { currencyReference: "Pounds" }, { currencyReference: "45.00" }, { total: "£45.00" }]) expect(readingShowsForeignCurrency({ fields: { ...fields, ...changes }, lines: [] })).toBe(false);
  });
});
