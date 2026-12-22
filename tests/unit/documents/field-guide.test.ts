import { describe, expect, it } from "vitest";

import { messages } from "@/i18n/config";
import {
  DOC_ZONES, FIELD_CONTROLS, FIELD_GUIDE, INVOICE_FIELDS, PAPER_KINDS, REVIEW_BLOCKS, RECEIPT_NUMBER_PATTERN, STATEMENT_FIELDS, guideEntry, invoiceFieldOrder, receiptNumberFor,
} from "@/modules/documents/field-guide";
import { statementReadingSchema } from "@/modules/worker/contract";
import { fields, REQUIRED_FIELDS } from "@/app/(app)/business/[businessId]/invoices/[invoiceId]/review-shared";

type Help = { label: string; question: string; hint: string; where: string };

describe("LH-082 field guide", () => {
  it("covers every invoice field of the review, for an invoice and for a receipt", () => {
    expect([...INVOICE_FIELDS].sort()).toEqual([...fields].sort());
    for (const paper of ["invoice", "receipt"] as const) {
      const covered = FIELD_GUIDE[paper].map((entry) => entry.field);
      for (const field of fields) expect(covered, `${paper}.${field}`).toContain(field);
      for (const block of REVIEW_BLOCKS.filter((name) => name !== "kind")) expect(covered, `${paper}.${block}`).toContain(block);
    }
  });

  it("covers every field the statement reader returns, plus the account it goes to", () => {
    // What the reader says about its own reading is not a field of the statement.
    const aboutTheReading = ["warnings", "textEvidence", "independentReading"];
    const readerFields = Object.keys(statementReadingSchema.shape).filter((key) => !aboutTheReading.includes(key));
    const covered = FIELD_GUIDE.bank_statement.map((entry) => entry.field);
    for (const field of readerFields) expect(covered, field).toContain(field);
    expect([...STATEMENT_FIELDS].sort()).toEqual([...covered].sort());
  });

  it("marks as required exactly what the server needs before it approves an invoice", () => {
    for (const paper of ["invoice", "receipt"] as const) {
      for (const field of INVOICE_FIELDS) expect(guideEntry(paper, field)?.required, `${paper}.${field}`).toBe((REQUIRED_FIELDS as readonly string[]).includes(field));
    }
  });

  it("gives every entry a valid control and zones, and words in English and Spanish", () => {
    for (const paper of PAPER_KINDS) {
      const seen = new Set<string>();
      for (const entry of FIELD_GUIDE[paper]) {
        expect(seen.has(entry.field), `${paper}.${entry.field} twice`).toBe(false);
        seen.add(entry.field);
        expect(FIELD_CONTROLS).toContain(entry.control);
        expect(entry.zones.length).toBeGreaterThan(0);
        for (const zone of entry.zones) expect(DOC_ZONES).toContain(zone);
        expect(entry.helpKey).toBe(`${paper}.${entry.field}`);
        for (const locale of ["en", "es"] as const) {
          const help = (messages[locale].capture.fields[paper] as Record<string, Help>)[entry.field];
          expect(help, `${locale} ${entry.helpKey}`).toBeDefined();
          for (const part of ["label", "question", "hint", "where"] as const) expect(help[part].trim().length, `${locale} ${entry.helpKey}.${part}`).toBeGreaterThan(0);
          // A hint is one short line, no full stop and no link (GOV.UK): the detail lives in "Where do I find it?".
          expect(help.hint.length, `${locale} ${entry.helpKey}.hint`).toBeLessThanOrEqual(60);
          expect(help.hint.endsWith("."), `${locale} ${entry.helpKey}.hint`).toBe(false);
        }
      }
    }
  });

  it("has words for every zone of the sketch in both languages", () => {
    for (const locale of ["en", "es"] as const) for (const zone of DOC_ZONES) expect(messages[locale].capture.zones[zone].length).toBeGreaterThan(0);
  });

  it("asks a receipt in its own order and keeps the rarely needed fields for the summary", () => {
    expect(invoiceFieldOrder("receipt")).toEqual(["supplier", "invoiceDate", "total", "taxAmount", "invoiceNumber"]);
    expect(invoiceFieldOrder("invoice")).toEqual(["supplier", "invoiceNumber", "invoiceDate", "dueDate", "currencyReference", "total", "taxAmount", "subtotal"]);
    expect(invoiceFieldOrder("receipt", { includeSummaryOnly: true })).toEqual(expect.arrayContaining(["currencyReference", "dueDate", "subtotal", "notes"]));
  });

  it("gives a receipt with no number one made from its date and its id", () => {
    expect(receiptNumberFor("3f9a2c7e-0000-4000-8000-000000000000", "2026-03-14")).toBe("TICKET-20260314-3F9A2C");
    expect(receiptNumberFor("ab", null, new Date("2026-12-21T10:00:00Z"))).toBe("TICKET-20261221-AB");
    expect(receiptNumberFor("---", "not a date", new Date("2026-12-21T10:00:00Z"))).toBe("TICKET-20261221-000000");
    expect(RECEIPT_NUMBER_PATTERN.test(receiptNumberFor("3f9a2c7e", "2026-03-14"))).toBe(true);
    // The server keeps up to 2000 characters per field; the number stays short.
    expect(receiptNumberFor("x".repeat(500), "2026-03-14").length).toBeLessThan(40);
  });
});
