/**
 * Route-driven flows of the S2 book (a sole trader registered for GST from 2026-07-01). Everything here goes through the
 * route handlers of `src/app/api` by the acceptance harness: no ledger post, no repository write. The invented figures live in
 * the table at the top of `s2-book.test.ts`; these helpers only act on them.
 */
import { vi } from "vitest";

import { buildSyntheticTemplate } from "../fixtures/workbook/synthetic-template";
import { HEADING_ACCOUNTS, XLSX, type OpenBooks } from "./books";
import type { World } from "./harness";

/**
 * `openBooks(w, "S2")` with one difference: the financial year runs 2026-04-01 to 2027-03-31, not the calendar year. Only one
 * year can be open at a time and the Q4 return is paid in January 2027, so that payment must fall inside the open year.
 * The steps and answers are those of `books.ts`.
 */
export async function openS2Books(w: World): Promise<OpenBooks> {
  const year = await w.ok<{ id: string }>("POST", `${w.base}/financial-years`, { startDate: "2026-04-01", endDate: "2027-03-31" });
  const form = new FormData();
  form.set("file", new File([new Uint8Array(await buildSyntheticTemplate())], "accounts.xlsx", { type: XLSX }));
  await w.ok("POST", `${w.base}/template`, undefined, { raw: form });
  const bank = await w.ok<{ id: string }>("POST", `${w.base}/money-accounts`, { name: "Main bank", kind: "bank", sheetName: "Current Account" });
  const cash = await w.ok<{ id: string }>("POST", `${w.base}/money-accounts`, { name: "Till cash", kind: "cash", sheetName: "Cash Float" });
  const listed = await w.ok<Array<{ id: string; displayName: string }>>("GET", `${w.base}/headings`);
  const headings: Record<string, string> = {};
  for (const heading of listed) headings[heading.displayName] = heading.id;
  for (const [name, account] of Object.entries(HEADING_ACCOUNTS)) await w.ok("PUT", `${w.base}/ledger/headings/${headings[name]}`, { accountKey: account });
  await w.ok("PUT", `${w.base}/profile`, { answers: [
    { key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" },
    { key: "gst_registered", value: "true", effectiveFrom: "2026-07-01" },
    { key: "gst_scheme", value: "invoice", effectiveFrom: "2026-07-01" },
    { key: "gst_frequency", value: "quarterly", effectiveFrom: "2026-07-01" },
  ] });
  return { yearId: year.id, bankAccountId: bank.id, cashAccountId: cash.id, headings };
}

export type Treatment = "standard" | "zero_rated" | "exempt";

export interface SaleSpec {
  key: string;
  customer: string;
  date: string;
  lines: Array<{ description: string; netPence: number; treatment: Treatment }>;
  /** A credit note for this many pence gross, dated `date`. */
  credit?: { date: string; grossPence: number };
  /** The day the customer pays what is left after the credit note, by a statement line; unpaid when absent. */
  paidOn?: string;
}

export interface PurchaseSpec {
  key: string;
  supplier: string;
  invoiceNumber: string;
  date: string;
  /** One coding per template heading; the amount is gross, as it is on the supplier's paper. */
  codings: Array<{ heading: string; grossPence: number; treatment: Treatment; gstPence?: number }>;
  /** The day the business pays the supplier, by a statement line; unpaid when absent. */
  paidOn?: string;
}

export interface StatementLine { date: string; narrative: string; amountPence: number }
export interface Statement { start: string; end: string; openingPence: number; lines: StatementLine[] }

export const pounds = (pence: number): string => `${pence < 0 ? "-" : ""}${Math.floor(Math.abs(pence) / 100)}.${String(Math.abs(pence) % 100).padStart(2, "0")}`;

// ------------------------------------------------------------------ sales

export interface IssuedSale { id: string; serialNumber: number; grossPence: number; gstPence: number; netPence: number }

export async function issueSale(w: World, sale: SaleSpec): Promise<IssuedSale> {
  const invoice = await w.ok<IssuedSale>("POST", `${w.base}/sales/invoices`, {
    customerName: sale.customer,
    issueDate: sale.date,
    reference: `S2-${sale.key}`,
    lines: sale.lines.map((line) => ({ description: line.description, netPence: line.netPence, gstTreatment: line.treatment })),
  });
  return invoice;
}

export async function issueCredit(w: World, invoiceId: string, credit: NonNullable<SaleSpec["credit"]>): Promise<IssuedSale> {
  return w.ok<IssuedSale>("POST", `${w.base}/sales/invoices/${invoiceId}/credit-notes`, { date: credit.date, creditPence: credit.grossPence, reason: "Returned goods" });
}

// ------------------------------------------------------------------ supplier invoices

/** A small valid PDF whose bytes are unique to `seed`, so the upload is not seen as a duplicate of another one. */
export function pdfBytes(seed: string): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n% ${seed}\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

export function uploadForm(seed: string, name: string): FormData {
  const form = new FormData();
  form.set("file", new File([pdfBytes(seed) as BlobPart], name, { type: "application/pdf" }));
  return form;
}

export interface UploadedPurchase { documentId: string; invoiceId: string }

export const uploadDocument = (w: World, seed: string) => w.call<{ id: string }>("POST", `${w.base}/documents`, undefined, { raw: uploadForm(`s2-${seed}`, `s2-${seed}.pdf`) });
/**
 * The PostgreSQL job store names a reading job `ocr-job-<milliseconds>`, so two readings in one millisecond collide. The harness
 * freezes the clock, so each reading moves it on by one millisecond first (see the report: a real race in production).
 */
export const processDocument = (w: World, documentId: string) => {
  vi.setSystemTime(new Date(Date.now() + 1));
  return w.call("POST", `/api/documents/${documentId}/process`, {});
};

export async function invoiceIdOf(w: World, documentId: string): Promise<string> {
  const listed = await w.ok<{ documents: Array<{ id: string; invoiceId: string | null }> }>("GET", `${w.base}/documents`);
  const invoiceId = listed.documents.find((candidate) => candidate.id === documentId)?.invoiceId;
  if (!invoiceId) throw new Error(`no invoice was read from document ${documentId}`);
  return invoiceId;
}

/** The review screen: the supplier's figures and one coding per heading, with the GST each carries. */
export const reviewPurchase = (w: World, books: OpenBooks, invoiceId: string, purchase: PurchaseSpec, taxPence: number) => {
  const total = purchase.codings.reduce((sum, coding) => sum + coding.grossPence, 0);
  return w.call("PATCH", `/api/invoices/${invoiceId}/review`, {
    supplier: purchase.supplier,
    invoiceNumber: purchase.invoiceNumber,
    invoiceDate: purchase.date,
    subtotal: pounds(total - taxPence),
    taxAmount: pounds(taxPence),
    total: pounds(total),
    currencyReference: "GBP",
    coding: purchase.codings.map((coding) => ({
      headingId: books.headings[coding.heading],
      amount: pounds(coding.grossPence),
      gstTreatment: coding.treatment,
      ...(coding.gstPence === undefined ? {} : { gstAmount: pounds(coding.gstPence) }),
    })),
  });
};

/** Uploads the supplier's paper, has it read (the fake reader), puts the figures in the review screen. Approving is a separate step. */
export async function enterPurchase(w: World, books: OpenBooks, purchase: PurchaseSpec, taxPence: number): Promise<UploadedPurchase> {
  const document = await uploadDocument(w, purchase.key);
  if (document.status >= 300) throw new Error(`upload of ${purchase.key} answered ${document.status}: ${document.text.slice(0, 200)}`);
  const processed = await processDocument(w, document.body.id);
  if (processed.status >= 300) throw new Error(`reading ${purchase.key} answered ${processed.status}: ${processed.text.slice(0, 200)}`);
  const invoiceId = await invoiceIdOf(w, document.body.id);
  const reviewed = await reviewPurchase(w, books, invoiceId, purchase, taxPence);
  if (reviewed.status >= 300) throw new Error(`review of ${purchase.key} answered ${reviewed.status}: ${reviewed.text.slice(0, 300)}`);
  return { documentId: document.body.id, invoiceId };
}

export const approvePurchase = (w: World, invoiceId: string) => w.call("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment: { status: "unpaid" } });

// ------------------------------------------------------------------ bank statements

export interface ImportedStatement { statementPeriodId: string; csv: string; period: Statement }

export function csvOf(lines: StatementLine[]): string {
  return ["Date,Description,Amount", ...lines.map((line) => `${line.date},${line.narrative},${pounds(line.amountPence)}`)].join("\n") + "\n";
}

export async function importStatement(w: World, books: OpenBooks, period: Statement): Promise<ImportedStatement> {
  const csv = csvOf(period.lines);
  const closingPence = period.openingPence + period.lines.reduce((sum, line) => sum + line.amountPence, 0);
  const result = await w.ok<{ statementPeriodId: string }>("POST", `${w.base}/statement-imports`, {
    accountId: books.bankAccountId,
    csv,
    period: { start: period.start, end: period.end, openingPence: period.openingPence, closingPence },
  });
  return { statementPeriodId: result.statementPeriodId, csv, period };
}

export interface TrayLine { id: string; narrative: string; amount: string; headingId: string | null }

export async function tray(w: World, yearId: string): Promise<TrayLine[]> {
  return w.ok<TrayLine[]>("GET", `${w.base}/statement-imports/tray?yearId=${yearId}`);
}

export async function movementId(w: World, yearId: string, narrative: string): Promise<string> {
  const found = (await tray(w, yearId)).find((line) => line.narrative === narrative);
  if (!found) throw new Error(`statement line "${narrative}" is not waiting in the tray`);
  return found.id;
}

export interface OpenItem { source: string; id: string; reference: string | null; contactName: string | null; outstandingPence: number }

export async function openItems(w: World): Promise<OpenItem[]> {
  return w.ok<OpenItem[]>("GET", `${w.base}/bank/open-items`);
}

/** Settles an open item from a statement line; `pence` is positive whichever way the money moved. */
export async function allocate(w: World, movement: string, item: OpenItem, pence: number): Promise<number> {
  const result = await w.call("POST", `${w.base}/bank/allocations`, { movementId: movement, parts: [{ source: item.source, itemId: item.id, amountPence: pence }] });
  if (result.status >= 300) throw new Error(`allocation of ${item.reference} answered ${result.status}: ${result.text.slice(0, 300)}`);
  return result.status;
}

export async function reconcilePeriod(w: World, periodId: string): Promise<void> {
  await w.ok("PATCH", `${w.base}/bank/periods/${periodId}`, { action: "reconcile" });
}

// ------------------------------------------------------------------ GST packs and what they show

export interface PackFigure { key: string; label: string; kind: string; value: number | string | null }
export interface PackSummary {
  id: string; kind: string; periodKey: string; version: number; status: string; figures: PackFigure[];
  ruleRows: Array<{ name: string; sourceUrl: string; readOn: string }>; payPence: number | null; payByDate: string | null;
}

export const boxOf = (pack: Pick<PackSummary, "figures">, box: number): number => pack.figures.find((figure) => figure.key === `box${box}`)!.value as number;

export async function buildGstPack(w: World, periodKey: string): Promise<{ status: number; pack: PackSummary }> {
  const result = await w.call<{ pack: PackSummary }>("POST", `${w.base}/filings/packs`, { kind: "gst_return", periodKey });
  if (result.status >= 300) throw new Error(`building the ${periodKey} GST pack answered ${result.status}: ${result.text.slice(0, 400)}`);
  return { status: result.status, pack: result.body.pack };
}

export async function readPack(w: World, packId: string) {
  return w.ok<{ pack: PackSummary; obligation: { status: string; filedOn: string | null; paidOn: string | null } | null; versions: Array<{ id: string; version: number; status: string }> }>("GET", `${w.base}/filings/packs/${packId}`);
}

export const approvePack = (w: World, packId: string) => w.call("POST", `${w.base}/filings/packs/${packId}/approve`, {});
export const markFiled = (w: World, packId: string, filedOn: string) => w.call("POST", `${w.base}/filings/packs/${packId}/filed`, { filedOn, reference: "S2 online return" });
export const markPaid = (w: World, packId: string, paidOn: string, amountPence: number) => w.call("POST", `${w.base}/filings/packs/${packId}/paid`, { paidOn, reference: "S2 bank payment", amountPence });

// ------------------------------------------------------------------ the ledger, read back

export interface TrialRow { account: { key: string }; openingPence: number; movementPence: number; closingPence: number }

export async function trialBalance(w: World, from: string, to: string): Promise<TrialRow[]> {
  return (await w.ok<{ rows: TrialRow[] }>("GET", `${w.base}/ledger/trial-balance?from=${from}&to=${to}`)).rows;
}

export const closing = (rows: TrialRow[], key: string): number => rows.find((row) => row.account.key === key)?.closingPence ?? 0;

/** What a state snapshot sees: every record a replay could add, read through list routes only. */
export async function snapshot(w: World, yearIds: string[]): Promise<unknown> {
  const journal = await w.ok<Array<{ id: string; sourceKind: string; sourceId: string; date: string }>>("GET", `${w.base}/ledger/journal`);
  const sales = await w.ok<Array<{ id: string; serialNumber: number; status: string; paidPence: number; grossPence: number }>>("GET", `${w.base}/sales/invoices`);
  const documents = await w.ok<{ documents: Array<{ id: string; invoiceId: string | null; status: string }> }>("GET", `${w.base}/documents`);
  const packs = await w.ok<{ packs: Array<{ id: string; kind: string; periodKey: string; version: number; status: string }> }>("GET", `${w.base}/filings/packs`);
  // Read without throwing: on PostgreSQL the GST routes answer 404 today (see the report); the snapshot then holds that answer.
  const corrections = await w.call<unknown[]>("GET", `${w.base}/gst/corrections`);
  const trays = await Promise.all(yearIds.map((yearId) => tray(w, yearId)));
  const periods = await w.ok<Array<{ id: string; status: string; periodStart: string }>>("GET", `${w.base}/bank/periods`);
  return {
    journal: journal.map((entry) => `${entry.id}|${entry.sourceKind}|${entry.sourceId}|${entry.date}`).sort(),
    sales: sales.map((invoice) => `${invoice.id}|${invoice.serialNumber}|${invoice.status}|${invoice.paidPence}|${invoice.grossPence}`).sort(),
    documents: documents.documents.map((document) => `${document.id}|${document.invoiceId}|${document.status}`).sort(),
    openItems: (await openItems(w)).map((item) => `${item.source}|${item.id}|${item.outstandingPence}`).sort(),
    packs: packs.packs.map((pack) => `${pack.id}|${pack.kind}|${pack.periodKey}|${pack.version}|${pack.status}`).sort(),
    corrections: corrections.status === 200 ? corrections.body.length : `answered ${corrections.status}`,
    tray: trays.flat().map((line) => `${line.id}|${line.headingId}`).sort(),
    periods: periods.map((period) => `${period.id}|${period.status}`).sort(),
  };
}
