import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import en from "../../../src/i18n/messages/en/payroll.json";
import es from "../../../src/i18n/messages/es/payroll.json";

function leaves(value: unknown, prefix = ""): Array<[string, string]> {
  if (typeof value === "string") return [[prefix, value]];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => leaves(child, prefix ? `${prefix}.${key}` : key));
}
const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
const lookup = (root: unknown, path: string) => path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], root);
const folder = join(__dirname, "../../../src/app/(app)/business/[businessId]/payroll");
const files = readdirSync(folder).filter((file) => /\.tsx$/.test(file)).map((file) => readFileSync(join(folder, file), "utf8"));
/** Every message key a file reads: `copy.a.b`, and `text.b` where the file says `const text = copy.a`. */
const keysRead = (file: string): string[] => {
  const alias = file.match(/const text = copy\.(\w+)/)?.[1];
  const direct = [...file.matchAll(/\bcopy\.([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)/g)].map((match) => match[1]);
  const aliased = alias ? [...file.matchAll(/\btext\.([A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*)/g)].map((match) => `${alias}.${match[1]}`) : [];
  return [...direct, ...aliased];
};

describe("payroll screen messages", () => {
  it("has the same keys in English and Spanish", () => {
    expect(leaves(es).map(([key]) => key).sort()).toEqual(leaves(en).map(([key]) => key).sort());
  });

  it("uses the same placeholders in both languages", () => {
    const spanish = new Map(leaves(es));
    for (const [key, text] of leaves(en)) expect(placeholders(spanish.get(key) ?? ""), key).toEqual(placeholders(text));
  });

  it("keeps ledger words off the screen, in both languages", () => {
    for (const [key, text] of leaves(en)) expect(text, `en.${key}`).not.toMatch(/debit|credit|journal|nominal/i);
    for (const [key, text] of leaves(es)) expect(text, `es.${key}`).not.toMatch(/debit|credit|journal|nominal|crédito|débito|asiento|diario/i);
  });

  it("has the sidebar label", () => {
    expect(en.nav.payroll).toBe("Staff pay");
    expect(es.nav.payroll).toBe("Nóminas");
    expect(en.title).toBe("Staff pay");
    expect(es.title).toBe("Nóminas");
  });

  it("is written to the owner as tú in Spanish, like the rest of the app", () => {
    for (const [key, text] of leaves(es)) expect(text, key).not.toMatch(/\b(usted|ustedes|añada|escriba|elija|revise|pegue|marque|pague|calcule|inténtelo|déjelo|pídalo|desmárquelo)\b/i);
  });

  it("has every key the page reads", () => {
    const used = files.flatMap(keysRead).filter((path) => !/^(basis|methods|contracts|warnings)$/.test(path));
    expect(used.length).toBeGreaterThan(40);
    for (const path of new Set(used)) {
      expect(lookup(en, path), `en ${path}`).toBeDefined();
      expect(lookup(es, path), `es ${path}`).toBeDefined();
    }
  });

  it("has no success sentence that names a status badge", () => {
    for (const text of [en.runs.done.calculated, en.runs.done.posted, en.runs.done.voided, es.runs.done.calculated, es.runs.done.posted, es.runs.done.voided, en.import.done, es.import.done, en.employees.saved, en.employees.savedNoNumbers]) {
      expect(text).not.toMatch(/in your books|en tus libros|not yet in your books/i);
    }
  });

  it("starts no button label with Pay or Pagar", () => {
    for (const text of [en.runs.create, en.runs.post, en.runs.void, en.employees.save, en.employees.saveChanges, en.employees.addNumbers, en.employees.edit, en.import.submit, en.return.show, en.employees.reveal]) expect(text).not.toMatch(/^pay/i);
    for (const text of [es.runs.create, es.runs.post, es.runs.void, es.employees.save, es.employees.saveChanges, es.employees.addNumbers, es.employees.edit, es.import.submit, es.return.show, es.employees.reveal]) expect(text).not.toMatch(/^pagar/i);
  });
});
