import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative as relativeTo, sep } from "node:path";

import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";

/** A path from the repository root with "/" on every system, as the lists below are written. */
const relative = (from: string, to: string) => relativeTo(from, to).split(sep).join("/");

/**
 * Principle 4: no "debit", "credit", "journal" or "nominal" on a screen an owner uses. This walks every page of the
 * business area, reads the message namespaces the page uses and the sentences written in the page's own files, and
 * walks the Stage 1 inbox and close-check sentences too. A hit outside the list below fails.
 */
const BANNED = /debit|credit|journal|nominal/i;
/** "In credit" is the sign word of a bank balance that is above zero, next to "Overdrawn". Plans A to F chose it for the signed amount field. */
const BANK_SIGN = /^In credit$/;

/**
 * Text this task does not own that uses the word for a document an invoice can have (a credit note). Each is excused by
 * where the text comes from, not by which page shows it: a page that reads an excused namespace is still checked for its own words.
 */
const KNOWN_FILES: Record<string, string> = {
  "src/app/(app)/business/[businessId]/sales": "the sales screens name credit notes: a document a sales invoice can have",
  "src/app/(app)/business/[businessId]/invoices/[invoiceId]/page.tsx": "the purchase invoice page names credit notes and the amount debited from a bank statement",
};
const KNOWN_NAMESPACES: Record<string, string> = {
  sales: "names credit notes",
  invoices: "the invoice review text names credit notes (kindCreditNote)",
};

const root = join(process.cwd(), "src/app/(app)");
const walk = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
  const path = join(directory, name);
  return statSync(path).isDirectory() ? walk(path) : [path];
});
const values = (node: unknown): string[] => (typeof node === "string" ? [node] : node && typeof node === "object" ? Object.values(node).flatMap(values) : []);
/** Sentences in source: string literals and JSX text with a space in them. */
const sentences = (source: string): string[] => [...source.matchAll(/(["'`])((?:(?!\1)[^\n\\])*?\s(?:(?!\1)[^\n\\])*?)\1/g)]
  .map((match) => match[2].replace(/\$\{[^}]*\}/g, ""))
  // A sentence starts with a capital and has no code in it: this leaves out identifiers and mispaired quotes.
  .filter((text) => /^[A-ZÁÉÍÓÚ¿¡][^[\]{}=;]*$/.test(text) && /[A-Za-z]{3}/.test(text));

describe("owner screens use no accountant words", () => {
  const pages = walk(root).filter((file) => file.endsWith("page.tsx"));

  it("finds the owner pages", () => {
    expect(pages.length).toBeGreaterThan(20);
  });

  it("would notice one: the reader finds a banned sentence, and the listed exceptions still exist", () => {
    expect(sentences('const label = "Issue a credit note"; const id = "debit_account";')).toEqual(["Issue a credit note"]);
    expect(values(messages.en.sales).some((text) => BANNED.test(text))).toBe(true);
    expect(values(messages.en.invoices).some((text) => BANNED.test(text))).toBe(true);
    expect(Object.keys(KNOWN_FILES).every((known) => walk(root).some((file) => relative(process.cwd(), file).startsWith(known)))).toBe(true);
  });

  it("has none in my own message namespace, in either language", () => {
    for (const locale of ["en", "es"] as const) expect(values(messages[locale].experience).filter((text) => BANNED.test(text)), locale).toEqual([]);
  });

  it("has none on a page's own files or in the namespaces it reads, outside the excused sources", () => {
    const hits: string[] = [];
    for (const page of pages) {
      const files = walk(join(page, "..")).filter((file) => /\.tsx?$/.test(file));
      for (const file of files) {
        const display = relative(process.cwd(), file);
        if (Object.keys(KNOWN_FILES).some((known) => display.startsWith(known))) continue;
        for (const text of sentences(readFileSync(file, "utf8")).filter((candidate) => BANNED.test(candidate))) hits.push(`${display}: ${text.slice(0, 100)}`);
      }
      const namespaces = new Set(files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/messages\[[^\]]+\]\.(\w+)/g)].map((match) => match[1])));
      for (const namespace of namespaces) {
        if (namespace in KNOWN_NAMESPACES) continue;
        for (const locale of ["en", "es"] as const) for (const text of values((messages[locale] as Record<string, unknown>)[namespace]).filter((candidate) => BANNED.test(candidate) && !BANK_SIGN.test(candidate))) hits.push(`${relative(process.cwd(), page)} reads ${locale}.${namespace}: ${text.slice(0, 100)}`);
      }
    }
    expect(hits).toEqual([]);
  });

  it("has none in the sentences of the Stage 1 inbox and close checks, outside the listed ones", () => {
    const sources = walk(join(process.cwd(), "src/modules")).filter((file) => /(registration|checks|close-checks|open-items)\.ts$/.test(file));
    const hits = sources.flatMap((file) => sentences(readFileSync(file, "utf8")).filter((text) => BANNED.test(text)).map((text) => `${relative(process.cwd(), file)}: ${text.slice(0, 100)}`));
    expect(hits).toEqual([]);
  });
});
