import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";

function keyPaths(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => keyPaths(child, prefix ? `${prefix}.${key}` : key));
}

describe("message files", () => {
  it("has the same keys in English and Spanish, base file and every workstream namespace", () => {
    expect(keyPaths(messages.es).sort()).toEqual(keyPaths(messages.en).sort());
  });

  it("has one namespace per workstream in both locales", () => {
    const namespaces = ["profile", "ledger", "purchases", "bank", "sales", "gst", "yearend", "reports", "payroll", "filings", "experience", "ui"];
    for (const locale of ["en", "es"] as const) {
      for (const namespace of namespaces) expect(messages[locale]).toHaveProperty(namespace);
    }
  });
});
