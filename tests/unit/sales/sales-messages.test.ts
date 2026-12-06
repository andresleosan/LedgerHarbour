import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";
import { poundsText, typedPence } from "../../../src/app/(app)/business/[businessId]/sales/money-format";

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
