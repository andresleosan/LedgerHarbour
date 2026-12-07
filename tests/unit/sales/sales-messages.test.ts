import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { statusOf } from "../../../src/app/(app)/business/[businessId]/sales/invoice-status";
import { poundsText, typedPence } from "../../../src/app/(app)/business/[businessId]/sales/money-format";
import type { InvoiceView } from "../../../src/app/(app)/business/[businessId]/sales/sales-api";

function leaves(value: unknown, prefix = ""): Array<[string, string]> {
  if (typeof value === "string") return [[prefix, value]];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => leaves(child, prefix ? `${prefix}.${key}` : key));
}
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe("sales copy", () => {
  it("uses the same placeholders in English and Spanish", () => {
    const spanish = new Map(leaves(messages.es.sales));
    for (const [key, text] of leaves(messages.en.sales)) expect(placeholders(spanish.get(key) ?? ""), key).toEqual(placeholders(text));
  });

  it("keeps accounting jargon out of owner-facing text", () => {
    const jargon = /\b(debit|journal|nominal)\b/i;
    for (const locale of ["en", "es"] as const) for (const [key, text] of leaves(messages[locale].sales)) expect(text, `${locale}.${key}`).not.toMatch(jargon);
  });
});

describe("sales money helpers", () => {
  it("formats pence with thousands separators", () => {
    expect(poundsText(123456)).toBe("£1,234.56");
    expect(poundsText(5)).toBe("£0.05");
    expect(poundsText(-100000000)).toBe("-£1,000,000.00");
  });

  it("reads typed pounds without floats and refuses negatives and zero", () => {
    expect(typedPence("120.50")).toBe(12050);
    expect(typedPence("£1,200")).toBe(120000);
    expect(typedPence("0")).toBeNull();
    expect(typedPence("-5")).toBeNull();
    expect(typedPence("abc")).toBeNull();
  });
});

describe("invoice status", () => {
  const copy = messages.en.sales;
  const open = { kind: "invoice", status: "issued", writtenOffOn: null, outstandingPence: 5000, dueDate: "2026-10-10", paymentStatus: "unpaid" } as unknown as InvoiceView;

  it("is Overdue only for an issued invoice that is past its due date with money still owed", () => {
    expect(statusOf(open, copy, "2026-12-07")).toEqual({ label: "Overdue", tone: "negative" });
    expect(statusOf(open, copy, "2026-10-10")).toEqual({ label: "Unpaid", tone: "warning" });
    expect(statusOf({ ...open, dueDate: null }, copy, "2026-12-07")).toEqual({ label: "Unpaid", tone: "warning" });
    expect(statusOf({ ...open, paymentStatus: "paid", outstandingPence: 0 } as InvoiceView, copy, "2026-12-07")).toEqual({ label: "Paid", tone: "positive" });
    expect(statusOf({ ...open, paymentStatus: "part_paid" } as InvoiceView, copy, "2026-10-09")).toEqual({ label: "Part paid", tone: "warning" });
  });

  it("keeps cancelled, written-off and credit-note documents neutral", () => {
    expect(statusOf({ ...open, status: "void" } as InvoiceView, copy, "2026-12-07").tone).toBe("neutral");
    expect(statusOf({ ...open, writtenOffOn: "2026-11-01" } as InvoiceView, copy, "2026-12-07")).toEqual({ label: "Written off", tone: "neutral" });
    expect(statusOf({ ...open, kind: "credit_note" } as InvoiceView, copy, "2026-12-07")).toEqual({ label: "Issued", tone: "neutral" });
  });
});
