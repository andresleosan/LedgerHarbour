import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import en from "../../../src/i18n/messages/en/gst.json";
import es from "../../../src/i18n/messages/es/gst.json";

function keyPaths(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object") return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => keyPaths(child, prefix ? `${prefix}.${key}` : key));
}

function leaves(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value === null || typeof value !== "object") return [];
  return Object.values(value as Record<string, unknown>).flatMap(leaves);
}

const lookup = (root: unknown, path: string) => path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], root);

const pageFolder = join(__dirname, "../../../src/app/(app)/business/[businessId]/gst");
const page = readdirSync(pageFolder).filter((name) => name.endsWith(".tsx")).map((name) => readFileSync(join(pageFolder, name), "utf8")).join("\n");

describe("GST screen messages", () => {
  it("has the same keys in English and Spanish", () => {
    expect(keyPaths(es).sort()).toEqual(keyPaths(en).sort());
  });

  it("keeps ledger jargon off the screen", () => {
    for (const text of leaves(en)) expect(text).not.toMatch(/debit|credit|journal|nominal/i);
    for (const text of leaves(es)) expect(text).not.toMatch(/débito|crédito|asiento|diario/i);
  });

  it("has the sidebar label and a sentence for every blocker and box", () => {
    for (const locale of [en, es]) {
      expect(lookup(locale, "nav.gst")).toBe("GST");
      for (const key of ["uncoded_lines", "bank_not_reconciled", "tray_not_empty", "not_supported"]) expect(typeof lookup(locale, `review.blockers.${key}`)).toBe("string");
      for (const box of [1, 2, 3, 4, 5, 6, 7, 8]) expect(typeof lookup(locale, `boxes.labels.${box}`)).toBe("string");
      for (const kind of ["payable", "refundable", "nil"]) expect(typeof lookup(locale, `settlement.${kind}`)).toBe("string");
    }
  });

  it("has every key the page reads", () => {
    const used = [...page.matchAll(/\bcopy\.([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)/g)].map((match) => match[1]);
    expect(used.length).toBeGreaterThan(40);
    for (const path of new Set(used)) {
      expect(lookup(en, path), `en ${path}`).toBeDefined();
      expect(lookup(es, path), `es ${path}`).toBeDefined();
    }
  });
});
