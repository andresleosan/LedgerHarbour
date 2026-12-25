/** Small helpers for `books-guards.test.ts`: one business, invented data, route calls only. */
import { vi } from "vitest";

import { openBooks, type BookKind, type OpenBooks } from "./books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "./harness";
import { csvOf, enterPurchase, trialBalance, type PurchaseSpec, type StatementLine } from "./s2-flows";

export interface Lab { w: World; books: OpenBooks; bankKey: string; cashKey: string }

/** The acceptance books of a kind (a workbook, a bank account and a till). S2 is registered for GST from July 2026. */
export async function lab(kind: BookKind, today = "2026-12-20T10:00:00Z", mode: AcceptanceMode = "memory"): Promise<Lab> {
  pinDate(today);
  const w = await createWorld(mode, "guards");
  const books = await openBooks(w, kind);
  if (kind === "S2") await w.ok("PUT", `${w.base}/profile`, { identifiers: { gstNumber: "G-GST-1", tin: "G-TIN-1" } });
  await w.ok("GET", `${w.base}/bank/open-items`);
  return { w, books, bankKey: `bank:${books.bankAccountId}`, cashKey: `bank:${books.cashAccountId}` };
}

export const GST_ALL_YEAR = [["gst_registered", "true"], ["gst_scheme", "invoice"], ["gst_frequency", "quarterly"]].map(([key, value]) => ({ key, value, effectiveFrom: "2026-01-01" }));

/** A business as an owner opens it today: the standard categories, no workbook. */
export async function plainLab(answers: Array<{ key: string; value: string; effectiveFrom: string }> = [], today = "2026-12-20T10:00:00Z"): Promise<Lab> {
  pinDate(today);
  const w = await createWorld("memory", "guards-plain");
  const year = await w.ok<{ id: string }>("POST", `${w.base}/financial-years`, { startDate: "2026-01-01", endDate: "2026-12-31" });
  const bank = await w.ok<{ id: string }>("POST", `${w.base}/money-accounts`, { name: "Main bank", kind: "bank", locale: "en" });
  const cash = await w.ok<{ id: string }>("POST", `${w.base}/money-accounts`, { name: "Till", kind: "cash", locale: "en" });
  await w.ok("PUT", `${w.base}/profile`, { answers: [{ key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" }, ...answers], identifiers: { gstNumber: "G-GST-2", tin: "G-TIN-2" } });
  const headings = Object.fromEntries((await w.ok<Array<{ id: string; displayName: string }>>("GET", `${w.base}/headings`)).map((heading) => [heading.displayName, heading.id]));
  await w.ok("GET", `${w.base}/bank/open-items`);
  return { w, books: { yearId: year.id, bankAccountId: bank.id, cashAccountId: cash.id, headings }, bankKey: `bank:${bank.id}`, cashKey: `bank:${cash.id}` };
}

export async function closeLab(l: Lab | undefined): Promise<void> {
  await l?.w.close();
  vi.useRealTimers();
}

/** One supplier invoice of one category; zero-rated unless said otherwise, so GST stays out of the way. */
export const bill = (key: string, date: string, grossPence: number, over: { supplier?: string; heading?: string; treatment?: "standard" | "zero_rated" | "exempt" } = {}): PurchaseSpec => ({
  key, supplier: over.supplier ?? `Supplier ${key}`, invoiceNumber: `N-${key}`, date,
  codings: [{ heading: over.heading ?? "Stock bought", grossPence, treatment: over.treatment ?? "zero_rated" }],
});

/** Enters and approves a supplier invoice; unpaid unless said otherwise. */
export async function purchase(l: Lab, spec: PurchaseSpec, payment: Record<string, unknown> = { status: "unpaid" }, taxPence = 0): Promise<string> {
  const { invoiceId } = await enterPurchase(l.w, l.books, spec, taxPence);
  await l.w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment });
  return invoiceId;
}

/** The closing balance of every account that is not nil: debits positive, credits negative. */
export async function balances(l: Lab, from = "2026-01-01", to = "2027-12-31"): Promise<Record<string, number>> {
  return Object.fromEntries((await trialBalance(l.w, from, to)).map((row) => [row.account.key, row.closingPence]).filter(([, pence]) => pence !== 0));
}

/** Imports a statement; its balances are the lines' own unless `balances` is false (a file that shows none). */
export async function statement(l: Lab, start: string, end: string, lines: StatementLine[], over: { openingPence?: number; accountId?: string; balances?: boolean } = {}) {
  const openingPence = over.openingPence ?? 0;
  const closingPence = openingPence + lines.reduce((sum, line) => sum + line.amountPence, 0);
  return l.w.call<{ imported: number; codedByRules: number; counts: { alreadyRecorded: number } }>("POST", `${l.w.base}/statement-imports`, {
    accountId: over.accountId ?? l.books.bankAccountId, csv: csvOf(lines), period: { start, end, ...(over.balances === false ? {} : { openingPence, closingPence }) },
  });
}

export interface MovementRow { id: string; movementDate: string; narrative: string; amount: string; headingId: string | null; kind?: string; moneyAccountId: string }
export const movements = (l: Lab) => l.w.ok<MovementRow[]>("GET", `${l.w.base}/movements?yearId=${l.books.yearId}`);
export async function movementCalled(l: Lab, narrative: string): Promise<MovementRow> {
  const found = (await movements(l)).filter((movement) => movement.narrative === narrative);
  if (found.length !== 1) throw new Error(`${found.length} movements called ${narrative}`);
  return found[0];
}

export interface Review { total: number; lines: Array<{ movementId: string; narrative: string; amountPence: number; answers: Array<{ kind: string; label: string; itemId?: string; headingId?: string }> }>; proposals: Record<string, { choice: { kind: string }; label: string; basis: string; sure: boolean }>; mayPay: string[]; gst?: boolean; owed?: Array<{ source: string; itemId: string; label: string; date: string; leftPence: number }> }
export const review = (l: Lab) => l.w.ok<Review>("GET", `${l.w.base}/review?yearId=${l.books.yearId}`);
