import { NextResponse } from "next/server";

import { getPersistenceContext } from "../persistence/repository-factory";
import { LedgerError } from "../ledger/contract";
import { InvoiceError, invoiceErrorBody, invoiceErrorStatus, type InvoiceDependencies } from "./invoice-service";
import type { InvoiceReviewDependencies } from "./invoice-review-service";
import type { CorrectInvoiceDependencies } from "./correct-invoice";
import type { UndoApprovalDependencies } from "./undo-approval";
import { MAX_REVIEW_PATCH_BYTES } from "./review-validation";

/** The payment, void and unpaid-list routes: repositories of the configured persistence mode. */
export function invoiceRouteDependencies(): InvoiceDependencies {
  const persistence = getPersistenceContext();
  return {
    tenancyRepository: persistence.tenancyRepository,
    documentRepository: persistence.documentRepository,
    invoices: persistence.invoiceRepository,
    transaction: persistence.transaction,
    codings: persistence.invoiceCodingRepository,
    headings: persistence.headingRepository,
    money: persistence.moneyRepository,
    ledger: persistence.ledgerStore,
    bank: persistence.bankRepository,
  };
}

/** The review's repositories: the ones above, the suppliers and their lines, and the reader's settings. */
export function invoiceReviewDependencies(): InvoiceReviewDependencies {
  const persistence = getPersistenceContext();
  return { ...invoiceRouteDependencies(), purchases: persistence.purchasesRepository, profileReader: persistence.profileReader, readerSettings: persistence.profileRepository };
}

/** Undoing an approval also asks what was matched or filed on top of it. */
export function undoApprovalDependencies(): UndoApprovalDependencies {
  const persistence = getPersistenceContext();
  return { ...invoiceRouteDependencies(), purchases: persistence.purchasesRepository, allocations: persistence.allocationReader, obligations: persistence.profileRepository };
}

/** Taking an approved invoice back may also have to let go of its bank line. */
export function correctInvoiceDependencies(): CorrectInvoiceDependencies {
  return { ...undoApprovalDependencies(), allocationWriter: getPersistenceContext().allocationWriter };
}

export function invoiceErrorResponse(error: unknown): NextResponse {
  if (error instanceof InvoiceError) return NextResponse.json(invoiceErrorBody(error), { status: invoiceErrorStatus(error.code) });
  if (error instanceof LedgerError) return NextResponse.json({ error: { code: error.code, message: "That period is locked." } }, { status: 409 });
  return NextResponse.json({ error: { code: "INVOICE_REQUEST_FAILED", message: "The invoice request could not be completed." } }, { status: 500 });
}

/** The request body as JSON, or undefined when it is not JSON or too large (the schema then refuses it). */
export async function readInvoiceJson(request: Request): Promise<unknown> {
  try {
    return await readBoundedInvoiceJson(request);
  } catch {
    return undefined;
  }
}

/** The request body as JSON, refused (thrown) past the review patch size before it is all read. */
export async function readBoundedInvoiceJson(request: Request): Promise<unknown> {
  const contentLength = request.headers.get("content-length");
  if (contentLength && Number.isFinite(Number(contentLength)) && Number(contentLength) > MAX_REVIEW_PATCH_BYTES) {
    throw new Error("review body too large");
  }
  if (!request.body) return request.json();

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > MAX_REVIEW_PATCH_BYTES) throw new Error("review body too large");
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}
