/** Helpers of the S1 book: uploads, state snapshots and the run-it-twice recorder. Everything goes through the route handlers. */
import { createHash } from "node:crypto";

import type { World } from "./harness";

export interface Replay {
  /** Which action was run twice. */
  name: string;
  firstStatus: number;
  secondStatus: number;
  /** The state snapshot taken after the first run and after the second. */
  before: string;
  after: string;
}

/** A small PDF-shaped file; the bytes differ per label so that every document has its own checksum. */
export function pdfBytes(label: string): Uint8Array {
  return new TextEncoder().encode(`%PDF-1.4\n% ${label}\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n`);
}

export function uploadForm(fileName: string, bytes: Uint8Array): FormData {
  const form = new FormData();
  form.set("file", new File([bytes as BlobPart], fileName, { type: "application/pdf" }));
  return form;
}

export const sha = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

type Json = Record<string, unknown>;

/**
 * Everything a second run must leave alone, as one string: the ids of every ledger entry (reversals included), the trial
 * balance, the documents with their invoices, the statement tray and periods, the open items, the packs and the filing
 * obligation. Timestamps are left out on purpose; the ids and states are what a duplicate would change.
 */
export async function stateOf(w: World, yearId: string): Promise<string> {
  const journal = await w.ok<Array<{ id: string; sourceKind: string; sourceId: string; reversesEntryId: string | null }>>("GET", `${w.base}/ledger/journal`);
  const tb = await w.ok<{ rows: Array<{ account: { key: string }; openingPence: number; movementPence: number; closingPence: number }> }>("GET", `${w.base}/ledger/trial-balance?from=2026-01-01&to=2026-12-31`);
  const documents = await w.ok<{ documents: Array<{ id: string; status: string; invoiceId: string | null }> }>("GET", `${w.base}/documents`);
  const invoices: Json[] = [];
  for (const document of documents.documents) {
    if (!document.invoiceId) continue;
    const review = await w.ok<{ invoice: { id: string; reviewState: string; paymentStatus?: string | null; paidOn?: string | null; total: string | null }; coding: unknown[] }>("GET", `/api/invoices/${document.invoiceId}/review`);
    invoices.push({ id: review.invoice.id, state: review.invoice.reviewState, payment: review.invoice.paymentStatus ?? null, paidOn: review.invoice.paidOn ?? null, total: review.invoice.total, coding: review.coding });
  }
  const tray = await w.ok<Array<{ id: string; headingId: string | null }>>("GET", `${w.base}/statement-imports/tray?yearId=${yearId}`);
  const periods = await w.ok<Array<{ period: { id: string; status: string; periodStart: string; periodEnd: string } }>>("GET", `${w.base}/bank/periods`);
  const openItems = await w.ok<unknown>("GET", `${w.base}/bank/open-items`);
  const packs = await w.ok<{ packs: Array<{ id: string; kind: string; version: number; status: string }> }>("GET", `${w.base}/filings/packs`);
  const obligations = await w.ok<{ periods: Array<{ kind: string; periodKey: string; status: string; filedOn: string | null; paidOn: string | null }> }>("GET", `${w.base}/obligations?from=2026-01-01&to=2027-12-31`);
  return JSON.stringify({
    journal: journal.map((entry) => [entry.id, entry.sourceKind, entry.sourceId, entry.reversesEntryId]).sort(),
    tb: tb.rows.map((row) => [row.account.key, row.openingPence, row.movementPence, row.closingPence]),
    documents: documents.documents.map((document) => [document.id, document.status, document.invoiceId]).sort(),
    invoices,
    tray: tray.map((row) => [row.id, row.headingId]).sort(),
    periods: periods.map((row) => [row.period.id, row.period.status]).sort(),
    openItems,
    packs: packs.packs.map((pack) => [pack.id, pack.kind, pack.version, pack.status]).sort(),
    obligations: obligations.periods.map((period) => [period.kind, period.periodKey, period.status, period.filedOn, period.paidOn]),
  });
}

/** Runs the recorded actions twice and keeps what the state looked like in between, for the idempotency test to judge. */
export function replayRecorder(w: World, yearId: string) {
  const replays: Replay[] = [];
  return {
    replays,
    /** Runs `action` twice and records the state after each run; the caller judges the answers. */
    async twice<R extends { status: number }>(name: string, action: () => Promise<R>): Promise<{ first: R; second: R }> {
      const first = await action();
      const before = await stateOf(w, yearId);
      const second = await action();
      const after = await stateOf(w, yearId);
      replays.push({ name, firstStatus: first.status, secondStatus: second.status, before, after });
      return { first, second };
    },
  };
}
