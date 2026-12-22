import { describe, expect, it } from "vitest";

import {
  accountsFor, answerFromStored, blockingFields, cardStatus, cardsFor, confirmableFields, manualSteps, paperWarnings, paperWarningTexts, paymentFrom, problemWith, proposedPayment, proposedSubtotal,
  readingTally, rememberRecent, resumeIndex, warningText,
} from "@/app/(app)/business/[businessId]/invoices/[invoiceId]/capture-shared";
import type { MoneyAccount } from "@/app/(app)/business/[businessId]/invoices/[invoiceId]/review-shared";
import enCapture from "@/i18n/messages/en/capture.json";
import esCapture from "@/i18n/messages/es/capture.json";
import en from "@/i18n/messages/en.json";
import es from "@/i18n/messages/es.json";
import { PAPER_NOTE_CODES } from "../../../src/modules/invoices/reader-paper";
import { INVOICE_WARNING_CODES, STATEMENT_WARNING_CODES } from "@/modules/worker/contract";
import { readySentence } from "@/ui/primitives/reader-ready";

// Invented values only (LH-082 examples): Example Stationery Ltd, INV-00123, 84.00.
const read = { supplier: "Example Stationery Ltd", invoiceNumber: "INV-00123", invoiceDate: "2026-03-14", dueDate: "", subtotal: "80.00", taxAmount: "4.00", total: "84.00", currencyReference: "GBP", notes: "" };
const local = { supplier: 0.79, invoiceNumber: 0.79, invoiceDate: 0.79, dueDate: 0.79, subtotal: 0.79, taxAmount: 0.79, total: 0.79, currencyReference: 0.79, notes: 0.79 };
const accounts: MoneyAccount[] = [
  { id: "bank-1", name: "Main bank", kind: "bank", isActive: true },
  { id: "cash-1", name: "Till", kind: "cash", isActive: true },
  { id: "bank-old", name: "Old bank", kind: "bank", isActive: false },
];

describe("LH-082 card status", () => {
  it("says Check this for every local reading (0.79 is under the 0.8 the server needs)", () => {
    expect(cardStatus("total", "84.00", local, [])).toBe("check");
  });

  it("says OK once the owner confirmed it (confidence 1)", () => {
    expect(cardStatus("total", "84.00", { ...local, total: 1 }, [])).toBe("ok");
  });

  it("always says Check this when the reader warned about the field, even at full confidence", () => {
    expect(cardStatus("total", "84.00", { ...local, total: 1 }, [{ field: "total", code: "sum_mismatch" }])).toBe("check");
  });

  it("tells an empty required field (could not be read) from an empty optional one", () => {
    expect(cardStatus("invoiceNumber", "", local, [])).toBe("unread");
    expect(cardStatus("dueDate", "", local, [])).toBe("empty");
  });

  it("keeps warnings about the lines or the document for the paper, not for a field card", () => {
    const warnings = [{ field: "lines[2].net", code: "sum_mismatch" }, { field: "document", code: "readers_disagree" }, { field: "supplier", code: "not_in_document" }];
    expect(paperWarnings(warnings).map((warning) => warning.field)).toEqual(["lines[2].net", "document"]);
  });
});

describe("LH-082 warning words", () => {
  const texts = { not_in_document: "Not on the paper", sum_mismatch: "Does not add up", sum_mismatch_total: "Total is not subtotal + GST", document: "A note on the paper" };

  it("says each field's warnings in words, once each, the same on the phone and on the full form", () => {
    const warnings = [{ field: "total", code: "sum_mismatch" }, { field: "dueDate", code: "not_in_document" }, { field: "dueDate", code: "not_in_document" }, { field: "supplier", code: "new_code" }];
    expect(warningText("total", warnings, texts)).toBe("Total is not subtotal + GST");
    expect(warningText("dueDate", warnings, texts)).toBe("Not on the paper");
    expect(warningText("supplier", warnings, texts)).toBe("A note on the paper");
    expect(warningText("notes", warnings, texts)).toBeUndefined();
  });

  it("never shows a code: an unknown one, or a word that is a text key but not a code, gets the general text", () => {
    const withOther = { ...texts, other: "Not sure of this", lines: "Lines do not add up" };
    expect(warningText("supplier", [{ field: "supplier", code: "new_code" }], withOther)).toBe("Not sure of this");
    expect(warningText("supplier", [{ field: "supplier", code: "lines" }], withOther)).toBe("Not sure of this");
  });

  it("says what the reader noted about the lines and the document by what it is, not by where", () => {
    const words = enCapture.warnings;
    const notes = paperWarningTexts([
      { field: "lines", code: "too_many_lines" },
      { field: "lines", code: "sum_mismatch" },
      { field: "lines[2].net", code: "not_in_document" },
      { field: "lines[3].net", code: "not_in_document" },
      { field: "document", code: "readers_disagree" },
      { field: "document", code: "brand_new" },
      { field: "total", code: "sum_mismatch" },
    ], words);
    expect(notes).toEqual([words.too_many_lines, words.lines, words.paper_not_in_document, words.paper_readers_disagree, words.document]);
  });

  it("says what the paper looks like, but not to who uploaded it as a receipt that it is one or is paid", () => {
    const words = esCapture.warnings;
    const note = (code: string) => [{ field: "document", code }];
    expect(paperWarningTexts(note("paper_credit_note"), words)).toEqual([words.paper_credit_note]);
    expect(paperWarningTexts(note("paper_paid"), words, "invoice")).toEqual([words.paper_paid]);
    expect(paperWarningTexts(note("paper_paid"), words, "receipt")).toEqual([]);
    expect(paperWarningTexts(note("paper_receipt"), words, "receipt")).toEqual([]);
    expect(paperWarningTexts(note("paper_credit_note"), words, "receipt")).toEqual([words.paper_credit_note]);
    // A receipt that may not be paid is still asked about; what kind of paper it is, the owner has said.
    expect(paperWarningTexts(note("paper_payment_unsure"), words, "receipt")).toEqual([words.paper_payment_unsure]);
    expect(paperWarningTexts(note("paper_kind_unsure"), words, "invoice")).toEqual([words.paper_kind_unsure]);
    expect(paperWarningTexts(note("paper_kind_unsure"), words, "receipt")).toEqual([]);
  });

  it("has words in English and Spanish for every warning code of the reader's contract, on every screen that shows them", () => {
    for (const capture of [enCapture, esCapture]) {
      const words = capture.warnings as Record<string, string>;
      for (const code of [...INVOICE_WARNING_CODES, ...STATEMENT_WARNING_CODES, ...PAPER_NOTE_CODES]) {
        expect(words[code], code).toEqual(expect.any(String));
        expect(warningText("supplier", [{ field: "supplier", code }], capture.warnings)).toBe(words[code]);
      }
      for (const key of ["other", "document", "lines", "paper_not_in_document", "paper_readers_disagree"]) expect(words[key], key).toEqual(expect.any(String));
    }
    for (const messages of [en, es]) {
      const words = messages.statementPdf.warnings as Record<string, string>;
      for (const code of STATEMENT_WARNING_CODES) expect(words[code], code).toEqual(expect.any(String));
      expect(words.other).toEqual(expect.any(String));
    }
  });
});

describe("LH-082 ready for review", () => {
  const confirmed = { supplier: 1, invoiceNumber: 1, invoiceDate: 1, dueDate: 1, subtotal: 1, taxAmount: 1, total: 1, currencyReference: 1, notes: 1 };

  it("counts a required detail left empty as missing, apart from the details to check", () => {
    // A receipt whose handwritten total was not read: the reader warned and left it empty.
    const tally = readingTally("receipt", { ...read, total: "" }, local, [{ field: "total", code: "not_in_document" }]);
    expect(tally).toEqual({ missing: 1, toCheck: 5, notes: 0 });
    expect(readySentence(tally, esCapture.reader)).toBe("Listo para revisar: falta 1 dato y comprueba 5");
    expect(readySentence(tally, enCapture.reader)).toBe("Ready for review: 1 detail missing, and check 5");
  });

  it("says everything was read only when nothing is missing, nothing waits and the reader noted nothing", () => {
    expect(readySentence(readingTally("invoice", read, confirmed, []), esCapture.reader)).toBe("Listo para revisar: se leyó todo");
    expect(readySentence(readingTally("invoice", read, confirmed, [{ field: "lines", code: "sum_mismatch" }]), esCapture.reader)).toBe("Listo para revisar: mira los avisos del lector");
    expect(readySentence(readingTally("invoice", { ...read, total: "" }, confirmed, []), esCapture.reader)).toBe("Listo para revisar: falta 1 dato");
    expect(readySentence(readingTally("invoice", { ...read, total: "", supplier: "" }, confirmed, []), esCapture.reader)).toBe("Listo para revisar: faltan 2 datos");
    expect(readySentence({ missing: 2, toCheck: 3, notes: 0 }, esCapture.reader)).toBe("Listo para revisar: faltan 2 datos y comprueba 3");
    expect(readySentence({ missing: 0, toCheck: 1, notes: 0 }, esCapture.reader)).toBe("Listo para revisar: comprueba 1 dato");
    expect(readySentence({ missing: 0, toCheck: 2, notes: 0 }, enCapture.reader)).toBe("Ready for review: check 2 details");
  });

  it("never says everything was read while it cannot count", () => {
    expect(readySentence(undefined, esCapture.reader)).toBe("Listo para revisar");
    expect(readySentence(undefined, enCapture.reader)).toBe("Ready for review");
  });
});

describe("LH-082 confirming", () => {
  it("confirms in one go only the filled, unwarned fields still waiting", () => {
    const warnings = [{ field: "total", code: "sum_mismatch" }];
    expect(confirmableFields("invoice", { ...read, invoiceNumber: "" }, local, warnings)).toEqual(["supplier", "invoiceDate", "currencyReference", "taxAmount", "subtotal"]);
  });

  it("blocks approval while a required field is empty, warned or unconfirmed", () => {
    expect(blockingFields(read, local, [])).toEqual(["supplier", "invoiceNumber", "invoiceDate", "total", "currencyReference"]);
    const confirmed = { ...local, supplier: 1, invoiceNumber: 1, invoiceDate: 1, total: 1, currencyReference: 1 };
    expect(blockingFields(read, confirmed, [])).toEqual([]);
    expect(blockingFields(read, confirmed, [{ field: "total", code: "readers_disagree" }])).toEqual(["total"]);
  });

  it("shows a receipt's cards in the receipt's order, plus its currency while that still blocks approval", () => {
    expect(cardsFor("receipt", read, local, []).map((card) => card.field)).toEqual(["supplier", "invoiceDate", "total", "taxAmount", "invoiceNumber", "currencyReference"]);
    expect(cardsFor("receipt", read, { ...local, currencyReference: 0.95 }, []).map((card) => card.field)).toEqual(["supplier", "invoiceDate", "total", "taxAmount", "invoiceNumber"]);
  });
});

describe("LH-082 step-by-step entry", () => {
  const nothing = { supplier: "", invoiceNumber: "", invoiceDate: "", dueDate: "", subtotal: "", taxAmount: "", total: "", currencyReference: "", notes: "" };
  const unanswered = { category: false, gstTreatment: false, payment: false };

  it("asks only what is missing or warned, then the category, GST and payment", () => {
    expect(manualSteps("receipt", nothing, [], unanswered)).toEqual(["supplier", "invoiceDate", "total", "taxAmount", "invoiceNumber", "category", "gstTreatment", "payment"]);
    expect(manualSteps("invoice", read, [{ field: "total", code: "sum_mismatch" }], { category: true, gstTreatment: true, payment: false })).toEqual(["dueDate", "total", "payment"]);
  });

  it("resumes at the first question still unanswered after a reload", () => {
    const steps = manualSteps("receipt", nothing, [], unanswered);
    expect(resumeIndex(steps, nothing, unanswered)).toBe(0);
    expect(resumeIndex(steps, { ...nothing, supplier: "Example Café", invoiceDate: "2026-03-14" }, unanswered)).toBe(2);
    // An optional question answered "not on the paper" is not asked again.
    expect(resumeIndex(steps, { ...nothing, supplier: "Example Café", invoiceDate: "2026-03-14", total: "8.40" }, unanswered, new Set(["taxAmount"]))).toBe(4);
    const all = { ...nothing, supplier: "A", invoiceDate: "2026-03-14", total: "8.40", taxAmount: "0.00", invoiceNumber: "T-1" };
    expect(resumeIndex(steps, all, { category: true, gstTreatment: true, payment: true })).toBe(steps.length);
  });

  it("checks each answer the way the server will read it", () => {
    expect(problemWith("total", "")).toBe("required");
    expect(problemWith("taxAmount", "")).toBeNull();
    expect(problemWith("total", "84,00")).toBe("amount");
    expect(problemWith("total", "84.00")).toBeNull();
    expect(problemWith("invoiceDate", "2026-02-30")).toBe("date");
    expect(problemWith("invoiceDate", "2026-02-28")).toBeNull();
    expect(problemWith("currencyReference", "eu")).toBe("currency");
    expect(problemWith("currencyReference", "EUR")).toBeNull();
  });

  it("proposes the subtotal from the total and the GST", () => {
    expect(proposedSubtotal("84.00", "4.00")).toBe("80.00");
    expect(proposedSubtotal("84.00", "")).toBeNull();
    expect(proposedSubtotal("4.00", "84.00")).toBeNull();
  });
});

describe("LH-082 payment answers", () => {
  it("proposes the paper's date, its total in pounds and the only account of the kind", () => {
    expect(proposedPayment(read, accountsFor("cash", "receipt", accounts))).toEqual({ accountId: "cash-1", paidOn: "2026-03-14", amount: "84.00" });
    expect(proposedPayment({ ...read, currencyReference: "EUR" }, accountsFor("account", "invoice", accounts))).toEqual({ accountId: "", paidOn: "2026-03-14", amount: "" });
  });

  it("pays a receipt's card from a bank account and its cash from a cash box", () => {
    expect(accountsFor("account", "receipt", accounts).map((account) => account.id)).toEqual(["bank-1"]);
    expect(accountsFor("cash", "receipt", accounts).map((account) => account.id)).toEqual(["cash-1"]);
    expect(accountsFor("account", "invoice", accounts).map((account) => account.id)).toEqual(["bank-1", "cash-1"]);
  });

  it("builds the payment the server is sent, or says why it cannot yet", () => {
    expect(paymentFrom("", "", "", "")).toBe("choose");
    expect(paymentFrom("unpaid", "", "", "")).toEqual({ status: "unpaid" });
    expect(paymentFrom("own", "", "", "")).toEqual({ status: "paid_privately" });
    expect(paymentFrom("cash", "cash-1", "2026-03-14", "")).toBe("invalid");
    expect(paymentFrom("cash", "cash-1", "2026-03-14", "84")).toEqual({ status: "paid", accountId: "cash-1", paidOn: "2026-03-14", amountDebited: "84.00" });
    expect(answerFromStored("paid", accounts[1])).toBe("cash");
    expect(answerFromStored("paid_privately", undefined)).toBe("own");
  });

  it("keeps the categories used lately at the front, without repeats", () => {
    expect(rememberRecent(["a", "b", "c"], "b")).toEqual(["b", "a", "c"]);
    expect(rememberRecent(["a", "b", "c", "d", "e", "f"], "g")).toEqual(["g", "a", "b", "c", "d", "e"]);
  });
});
