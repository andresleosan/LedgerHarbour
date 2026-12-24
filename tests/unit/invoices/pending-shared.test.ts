import { describe, expect, it } from "vitest";

import { pendingState, pendingSum, receiptAnswers } from "@/app/(app)/business/[businessId]/invoices/_components/pending-shared";
import { totalText } from "@/app/(app)/business/[businessId]/invoices/_components/invoice-text";
import { isUnknownNote, mustChooseCurrency } from "@/app/(app)/business/[businessId]/invoices/[invoiceId]/capture-shared";
import { PAPER_NOTE_CODES } from "@/modules/invoices/reader-paper";
import { INVOICE_WARNING_CODES } from "@/modules/worker/contract";
import type { PendingInvoice } from "@/modules/invoices/pending-invoices";

// Invented supplier and amounts.
const base: PendingInvoice = {
  id: "i1", updatedAt: "2026-08-01T10:00:00.000Z", documentId: "d1", supplier: "Example Stationery Ltd", invoiceDate: "2026-03-14", total: "84.00", taxAmount: "4.00", currencyReference: "GBP", kind: "invoice",
  unread: false, started: false, isReceipt: false, agreed: false, coding: [], headingId: "h1", categoryName: "Stationery", warnings: [], choices: [],
};
const of = (change: Partial<PendingInvoice>) => pendingState({ ...base, ...change });
const note = (code: string, field = "document") => ({ warnings: [{ field, code }] });

describe("what an invoice waiting in a list still asks", () => {
  it("is ready only when its own screen would ask and warn about nothing", () => {
    expect(of({})).toEqual({ state: "ready" });
    expect(of({ taxAmount: null, currencyReference: null })).toEqual({ state: "ready" });
    expect(of(note("paper_new_supplier"))).toEqual({ state: "ready" });
  });

  it("says the one thing that stops it", () => {
    expect(of({ invoiceDate: null })).toEqual({ state: "blocked", reason: { kind: "missing", field: "invoiceDate" } });
    expect(of({ total: "0.00" })).toEqual({ state: "blocked", reason: { kind: "check", field: "total" } });
    expect(of(note("sum_mismatch", "taxAmount"))).toEqual({ state: "blocked", reason: { kind: "check", field: "taxAmount" } });
    expect(of({ choices: [{ field: "total", options: [{ value: "84.00", readable: true }, { value: "34.00", readable: true }] }] })).toEqual({ state: "blocked", reason: { kind: "choose", field: "total" } });
    expect(of({ headingId: null })).toEqual({ state: "blocked", reason: { kind: "category" } });
    expect(of({ currencyReference: "EUR", ...note("paper_not_pounds") })).toEqual({ state: "blocked", reason: { kind: "currency" } });
    for (const [code, kind] of [["paper_possible_duplicate", "duplicate"], ["paper_payment_filed", "filed"], ["paper_other", "other"], ["paper_not_proven", "compare"], ["paper_paid", "payment"]] as const) {
      expect(of(note(code))).toEqual({ state: "blocked", reason: { kind } });
    }
  });

  it("asks how a receipt was paid even when its payment may be in the bank: the answer settles which", () => {
    expect(of({ isReceipt: true, ...note("paper_payment_filed") })).toEqual({ state: "ask", question: "receipt" });
  });

  it("stops what the server stopped, and any code it was never told about", () => {
    expect(of(note("paper_unusual_total"))).toEqual({ state: "blocked", reason: { kind: "unusual" } });
    expect(of({ currencyReference: null, ...note("paper_other_currency", "currencyReference") })).toEqual({ state: "blocked", reason: { kind: "currency" } });
    for (const field of ["document", "dueDate", "lines[0].net"]) expect(of(note("paper_brand_new", field))).toEqual({ state: "blocked", reason: { kind: "note" } });
    expect(of(note("something_else"))).toEqual({ state: "blocked", reason: { kind: "note" } });
    // What says nothing about the money goes on as before.
    for (const code of ["paper_jersey_pounds", "paper_no_currency"]) expect(of(note(code, "currencyReference"))).toEqual({ state: "ready" });
    expect(of(note("not_in_document", "dueDate"))).toEqual({ state: "ready" });
  });

  it("asks which currency a paper not in pounds goes in until a person has said it", () => {
    const code = (...codes: string[]) => codes.map((one) => ({ code: one }));
    expect(mustChooseCurrency(code("paper_other_currency"), 1)).toBe(true);
    expect(mustChooseCurrency(code("paper_not_pounds"), 0.79)).toBe(true);
    expect(mustChooseCurrency(code("paper_not_pounds"), 1)).toBe(false);
    for (const none of ["paper_jersey_pounds", "paper_no_currency"]) expect(mustChooseCurrency(code(none), 0)).toBe(false);
  });

  it("knows every code the server sends today: one added there fails here until this list decides about it", () => {
    for (const code of [...PAPER_NOTE_CODES, ...INVOICE_WARNING_CODES]) expect(isUnknownNote(code), code).toBe(false);
  });

  it("never shows an amount in another currency as pounds", () => {
    expect(totalText({ total: "1000.00", currencyReference: null, warnings: [{ code: "paper_other_currency" }] })).toBe("1000.00");
    expect(totalText({ total: "1000.00", currencyReference: null })).toBe("£1,000.00");
  });

  it("asks how a receipt was paid with what the paper and the accounts say, and nothing made up", () => {
    expect(of({ isReceipt: true, ...note("paper_paid") })).toEqual({ state: "ask", question: "receipt" });
    const accounts = [{ id: "b1", name: "Main bank", kind: "bank" as const }, { id: "c1", name: "Till", kind: "cash" as const }, { id: "c2", name: "Van cash", kind: "cash" as const }];
    expect(receiptAnswers(base, accounts).map(({ answer, accountId, accountName, paidOn, amount }) => [answer, accountId, accountName, paidOn, amount])).toEqual([
      ["account", "b1", null, "2026-03-14", "84.00"], ["cash", "c1", "Till", "2026-03-14", "84.00"], ["cash", "c2", "Van cash", "2026-03-14", "84.00"], ["own", "", null, "", ""],
    ]);
    expect(receiptAnswers({ ...base, currencyReference: "EUR" }, accounts).map(({ answer }) => answer)).toEqual(["own"]);
  });

  it("adds up in pounds only, with a credit note taking away", () => {
    expect(pendingSum([base, { ...base, kind: "credit_note", total: "4.00" }])).toBe(8000);
    expect(pendingSum([base, { ...base, currencyReference: "EUR" }])).toBeNull();
  });
});
