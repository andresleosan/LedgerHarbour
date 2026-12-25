/** Purchases against the bank and the books, by route: shared by `purchase-books.test.ts`. Invented data. */
import { randomUUID } from "node:crypto";

import { vi } from "vitest";

import { settleInvoiceReading } from "../../src/modules/invoices/invoice-reading";
import type { WorkerJob } from "../../src/modules/worker/queue";
import { openBooks, type BookKind, type OpenBooks } from "./books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "./harness";
import { csvOf, enterPurchase, trialBalance, uploadDocument, type PurchaseSpec, type StatementLine, type Treatment } from "./s2-flows";

export interface Lab { w: World; books: OpenBooks }

/** PURCHASE_BOOKS_MODE=postgres runs the file on PGlite. */
const MODE: AcceptanceMode = process.env.PURCHASE_BOOKS_MODE === "postgres" ? "postgres" : "memory";

/** S1 is not registered for GST; S2 is from 2026-07-01, on the invoice scheme. */
export async function openLab(kind: BookKind, today = "2026-12-20T10:00:00Z"): Promise<Lab> {
  pinDate(today);
  const w = await createWorld(MODE, "purchase-books");
  const books = await openBooks(w, kind);
  if (kind === "S2") await w.ok("PUT", `${w.base}/profile`, { identifiers: { gstNumber: "P-GST-1", tin: "P-TIN-1" } });
  // Loads the registry through a bank route first: PostgreSQL's open items need it (see s2-book.test.ts).
  await w.ok("GET", `${w.base}/bank/open-items`);
  return { w, books };
}

export async function closeLab(l: Lab | undefined): Promise<void> {
  await l?.w.close();
  vi.useRealTimers();
}

export const paper = (key: string, date: string, grossPence: number, over: { supplier?: string; heading?: string; treatment?: Treatment } = {}): PurchaseSpec => ({
  key, supplier: over.supplier ?? `Supplier ${key}`, invoiceNumber: `N-${key}`, date,
  codings: [{ heading: over.heading ?? "Stock bought", grossPence, treatment: over.treatment ?? "standard" }],
});

/** The GST inside a gross amount at 5%. */
export const tax = (grossPence: number) => Math.round((grossPence * 5) / 105);

/** Enters and approves a paper whose printed GST is `taxPence`; answers with the status of the approval. */
export async function buy(l: Lab, spec: PurchaseSpec, payment: Record<string, unknown>, taxPence: number) {
  const { invoiceId, documentId } = await enterPurchase(l.w, l.books, spec, taxPence);
  const { status, body } = await approve(l, invoiceId, payment);
  return { invoiceId, documentId, status, code: body?.error?.code };
}
export const approve = (l: Lab, invoiceId: string, payment: Record<string, unknown>) =>
  l.w.call<{ error?: { code?: string } }>("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment });

export const fromBank = (l: Lab, paidOn: string, amountDebited: string) => ({ status: "paid", accountId: l.books.bankAccountId, paidOn, amountDebited });

export interface PaperRead { supplier: string; invoiceNumber: string; invoiceDate: string; subtotal: string | null; taxAmount: string | null; total: string }

/** The local reader delivers a paper it has no doubt about; answers with the invoice as it is left (approved when it entered by itself) and its categories. */
export async function readerDelivers(l: Lab, fields: PaperRead, lines: Array<{ net: string; gst: string | null }> = []) {
  const p = l.w.persistence;
  const { body: { id } } = await uploadDocument(l.w, fields.invoiceNumber);
  await p.documentRepository.setStatusIf(id, (await p.documentRepository.getStatus(id as never))!, "processing");
  const job = { id: randomUUID(), businessId: l.w.businessId, kind: "invoice_read", subjectId: id } as unknown as WorkerJob;
  const output = {
    fields: { ...fields, dueDate: null, currencyReference: "GBP" }, supplierGstNumber: null, lines: lines.map((line) => ({ description: "Item", quantity: 1, ...line })), textLayer: true, warnings: [],
    checks: { evidence: true, secondReader: false, sums: true }, paper: { kind: "invoice", payment: "unpaid" },
  };
  await settleInvoiceReading(job, { ok: true, output } as never, {
    tenancyRepository: p.tenancyRepository, documentRepository: p.documentRepository, invoices: p.invoiceRepository, jobs: p.jobRepository, storage: p.storage, transaction: p.transaction, codings: p.invoiceCodingRepository,
    headings: p.headingRepository, money: p.moneyRepository, ledger: p.ledgerStore, purchases: p.purchasesRepository, profileReader: p.profileReader, readerSettings: p.profileRepository, classifier: null, chart: p.chartReader,
  });
  const invoice = (await p.invoiceRepository.findByDocumentId(id as never))!;
  return { invoice, coding: await p.invoiceCodingRepository.list(l.w.businessId, invoice.id) };
}

/** Box 7, the GST a return claims back. */
export const claimed = async (l: Lab, from: string, to: string) => (await l.w.ok<{ return: { boxes: number[] } }>("GET", `${l.w.base}/gst/returns?from=${from}&to=${to}`)).return.boxes[6];

/** Every account that is not nil, to the end of 2027. */
export async function books(l: Lab, from = "2026-01-01", to = "2027-12-31"): Promise<Record<string, number>> {
  const bank = `bank:${l.books.bankAccountId}`;
  return Object.fromEntries((await trialBalance(l.w, from, to)).filter((row) => row.closingPence !== 0).map((row) => [row.account.key === bank ? "bank" : row.account.key, row.closingPence]));
}

/** Imports the lines as a statement of the bank account and gives their movement ids, by narrative. */
export async function statement(l: Lab, lines: StatementLine[], yearId = l.books.yearId): Promise<Record<string, string>> {
  await l.w.ok("POST", `${l.w.base}/statement-imports`, { accountId: l.books.bankAccountId, csv: csvOf(lines) });
  const saved = await l.w.ok<Array<{ id: string; narrative: string }>>("GET", `${l.w.base}/movements?yearId=${yearId}`);
  return Object.fromEntries(saved.map((movement) => [movement.narrative, movement.id]));
}

export const match = (l: Lab, movementId: string, itemId: string, amountPence: number, source = "purchase_invoice") =>
  l.w.call<{ error?: { code?: string } }>("POST", `${l.w.base}/bank/allocations`, { movementId, parts: [{ source, itemId, amountPence }] });

/** The statement lines still waiting for the owner. */
export const waiting = async (l: Lab) => (await l.w.ok<{ lines: Array<{ movementId: string }> }>("GET", `${l.w.base}/review`)).lines.map((line) => line.movementId);
