import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { describe, expect, it } from "vitest";

import { messages } from "../../../src/i18n/config";

/**
 * Principle 4: no "debit", "credit", "journal" or "nominal" on a screen an owner uses. This walks every page of the
 * business area, reads the message namespaces the page uses and the sentences written in the page's own files, and
 * walks the Stage 1 inbox and close-check sentences too. A hit outside the list below fails.
 */
const BANNED = /debit|credit|journal|nominal/i;

/** Pages and sources whose files this task does not own. Each hit is a document name the app's other screens already use. */
const KNOWN: Record<string, string> = {
  "src/app/(app)/business/[businessId]/sales": "the sales namespace names credit notes: a document an invoice can have; for the owner of that workstream to rename if Luis wants",
  "src/app/(app)/business/[businessId]/invoices/[invoiceId]/page.tsx": "the purchase invoice page names credit notes and the amount debited from a bank statement",
  "namespace:onboarding": "the base file's invoice review text names credit notes",
  "namespace:invoices": "the base file's invoice review text names credit notes",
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
    expect(values(messages.en.onboarding).concat(values(messages.en.invoices)).some((text) => BANNED.test(text))).toBe(true);
  });

  it("has none in my own message namespace, in either language", () => {
    for (const locale of ["en", "es"] as const) expect(values(messages[locale].experience).filter((text) => BANNED.test(text)), locale).toEqual([]);
  });

  it("has none on a page, its files or the namespaces it reads, outside the listed ones", () => {
    const hits: string[] = [];
    for (const page of pages) {
      const folder = join(page, "..");
      const files = walk(folder).filter((file) => /\.(tsx?|css)$/.test(file) && !file.endsWith(".css"));
      const display = relative(process.cwd(), page);
      const texts = files.flatMap((file) => sentences(readFileSync(file, "utf8")));
      const namespaces = new Set(files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(/messages\[[^\]]+\]\.(\w+)/g)].map((match) => match[1])));
      for (const namespace of namespaces) for (const locale of ["en", "es"] as const) texts.push(...values((messages[locale] as Record<string, unknown>)[namespace]));
      const known = Object.keys(KNOWN).some((key) => display.startsWith(key) || [...namespaces].some((namespace) => key === `namespace:${namespace}`));
      for (const text of texts.filter((candidate) => BANNED.test(candidate))) if (!known) hits.push(`${display}: ${text.slice(0, 100)}`);
    }
    expect(hits).toEqual([]);
  });

  it("has none in the sentences of the Stage 1 inbox and close checks, outside the listed ones", () => {
    const sources = walk(join(process.cwd(), "src/modules")).filter((file) => /(registration|checks|close-checks|open-items)\.ts$/.test(file));
    const hits = sources.flatMap((file) => sentences(readFileSync(file, "utf8")).filter((text) => BANNED.test(text)).map((text) => `${relative(process.cwd(), file)}: ${text.slice(0, 100)}`));
    expect(hits).toEqual([]);
  });
});
