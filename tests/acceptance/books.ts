/** Shared set-up of the four acceptance books, done only through routes. Each book file adds its own year of activity. */
import { buildSyntheticTemplate } from "../fixtures/workbook/synthetic-template";
import { expect } from "vitest";

import type { Rule } from "../../src/modules/rules";
import type { World } from "./harness";

export type BookKind = "S1" | "S2" | "C1" | "E";
export const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/** The template headings the books use, mapped to standard-chart accounts. A heading not listed stays unmapped. */
export const HEADING_ACCOUNTS: Record<string, string> = {
  "Sales": "income.sales",
  "Sundry income": "income.other",
  "Stock bought": "cos.purchases",
  "Freight in": "cos.purchases",
  "Premises": "expense.premises",
  "Staff costs": "expense.wages",
  "Phone": "expense.office",
  "Owner capital": "owner_capital",
  "Owner drawings": "owner_drawings",
};

const ANSWERS: Record<BookKind, Array<{ key: string; value: string; effectiveFrom: string }>> = {
  S1: [{ key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" }],
  S2: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" },
    { key: "gst_registered", value: "true", effectiveFrom: "2026-07-01" },
    { key: "gst_scheme", value: "invoice", effectiveFrom: "2026-07-01" },
    { key: "gst_frequency", value: "quarterly", effectiveFrom: "2026-07-01" },
  ],
  C1: [
    { key: "legal_form", value: "company", effectiveFrom: "2026-01-01" },
    { key: "company_activity", value: "none", effectiveFrom: "2026-01-01" },
    { key: "jersey_resident", value: "true", effectiveFrom: "2026-01-01" },
  ],
  E: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" },
    { key: "employer", value: "true", effectiveFrom: "2026-01-01" },
  ],
};

export interface OpenBooks {
  yearId: string;
  bankAccountId: string;
  cashAccountId: string;
  /** Template heading name to heading id. */
  headings: Record<string, string>;
}

/**
 * Financial year 2026-01-01 to 2026-12-31, the synthetic accounts template, one bank account ("Current Account" sheet) and one
 * cash account ("Cash Float" sheet), the headings above mapped to accounts, and the profile answers of the kind: all by route.
 */
export async function openBooks(w: World, kind: BookKind): Promise<OpenBooks> {
  const year = await w.ok<{ id: string }>("POST", `${w.base}/financial-years`, { startDate: "2026-01-01", endDate: "2026-12-31" });
  const form = new FormData();
  form.set("file", new File([new Uint8Array(await buildSyntheticTemplate())], "accounts.xlsx", { type: XLSX }));
  await w.ok("POST", `${w.base}/template`, undefined, { raw: form });
  const bank = await w.ok<{ id: string }>("POST", `${w.base}/money-accounts`, { name: "Main bank", kind: "bank", sheetName: "Current Account" });
  const cash = await w.ok<{ id: string }>("POST", `${w.base}/money-accounts`, { name: "Till cash", kind: "cash", sheetName: "Cash Float" });
  const listed = await w.ok<Array<{ id: string; displayName: string }>>("GET", `${w.base}/headings`);
  const headings: Record<string, string> = {};
  for (const heading of listed) headings[heading.displayName] = heading.id;
  for (const [name, account] of Object.entries(HEADING_ACCOUNTS)) {
    await w.ok("PUT", `${w.base}/ledger/headings/${headings[name]}`, { accountKey: account });
  }
  await w.ok("PUT", `${w.base}/profile`, { answers: ANSWERS[kind] });
  return { yearId: year.id, bankAccountId: bank.id, cashAccountId: cash.id, headings };
}

/** NFR-5: every rule row a pack used says where it came from and when it was read. */
export function expectRulesSourced(rows: Rule[], expectedNames: string[] = []): void {
  expect(rows.length, "the pack lists the rule rows it used").toBeGreaterThan(0);
  for (const name of expectedNames) expect(rows.map((row) => row.name), `rule row ${name} is listed`).toContain(name);
  for (const row of rows) {
    expect(row.sourceUrl, `${row.name} sourceUrl`).toMatch(/^https:\/\/\S+$/);
    expect(row.readOn, `${row.name} readOn`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
}
