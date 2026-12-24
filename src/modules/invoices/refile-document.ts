import type { StatementReadingRepository } from "../bank/reading-repository";
import { discardStatementReading, type StatementPdfDependencies } from "../bank/statement-pdf";
import { DOCUMENT_ERROR_CODES, DocumentError, mapBoundaryError, type Document, type OtherDocumentType } from "../documents/document-service";
import { requireCapability } from "../permissions/authorize";
import { resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import { requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { createTenantContext } from "../tenancy/tenant-context";
import { discardInvoice } from "./invoice-payment-service";
import { cancelInvoiceReading, type InvoiceReadingDependencies } from "./invoice-reading";
import type { InvoiceDependencies } from "./invoice-service";
import type { DocumentId } from "./ocr-provider";

async function editableDocument(documentId: string, actor: OnboardingActor, { tenancyRepository, documentRepository }: Pick<InvoiceReadingDependencies, "tenancyRepository" | "documentRepository">) {
  const document = await documentRepository.findById(documentId);
  if (!document) throw new DocumentError(DOCUMENT_ERROR_CODES.DOCUMENT_NOT_FOUND);
  const actorId = await resolveOnboardingActor(tenancyRepository, actor);
  try {
    const membership = await createTenantContext(tenancyRepository).requireBusinessAccess(actorId, document.businessId);
    requireCapability(membership, "edit_finance");
    await requireBusinessOperational(tenancyRepository, document.businessId);
  } catch (error) {
    throw mapBoundaryError(error);
  }
  return { document, actorId };
}

/**
 * The owner says that a paper taken for a statement is an invoice: its reading as a statement is dropped and it becomes a
 * purchase, to be read as one. One whose lines are in the bank, or are going in, stays: the books point at it.
 */
export async function refileAsInvoice(documentId: string, actor: OnboardingActor, dependencies: InvoiceReadingDependencies & { statements: StatementPdfDependencies & { readings: StatementReadingRepository } }): Promise<Document> {
  const { document } = await editableDocument(documentId, actor, dependencies);
  if (document.documentType === undefined) return document;
  if (document.documentType !== "bank_statement") throw new DocumentError(DOCUMENT_ERROR_CODES.IN_USE);
  const live = await dependencies.statements.readings.findLiveByHash(document.businessId, document.checksum);
  if (live) {
    // Refused by itself when the statement is confirmed or being confirmed.
    try { await discardStatementReading(document.businessId, live.id, actor, dependencies.statements); } catch { throw new DocumentError(DOCUMENT_ERROR_CODES.IN_USE); }
  }
  const refiled = await dependencies.documentRepository.clearDocumentType?.(documentId, "bank_statement");
  if (!refiled) throw new DocumentError(DOCUMENT_ERROR_CODES.IN_USE);
  return refiled;
}

/**
 * The owner says that a paper read as a purchase is something else (a bank statement, a licence…): its reading is stopped,
 * its unapproved invoice is discarded with its usual audit, and the file is kept as that kind of paper. One whose invoice
 * was ever approved stays as it is: the books point at it.
 */
export async function refileDocument(documentId: string, target: { type: OtherDocumentType; year: number }, actor: OnboardingActor, dependencies: InvoiceReadingDependencies & Pick<InvoiceDependencies, "transaction">): Promise<Document> {
  const { tenancyRepository, documentRepository, invoices } = dependencies;
  const { document, actorId } = await editableDocument(documentId, actor, dependencies);
  if (document.documentType !== undefined) {
    if (document.documentType === target.type) return document;
    throw new DocumentError(DOCUMENT_ERROR_CODES.IN_USE);
  }
  if (document.status === "processing") {
    try { await cancelInvoiceReading(documentId, actorId, dependencies); } catch { throw new DocumentError(DOCUMENT_ERROR_CODES.IN_USE); }
  }
  const invoice = await invoices.findByDocumentId(documentId as DocumentId);
  if (invoice?.reviewState === "approved") throw new DocumentError(DOCUMENT_ERROR_CODES.IN_USE);
  if (invoice) {
    try {
      await discardInvoice(invoice.id, actorId, { tenancyRepository, documentRepository, invoices, transaction: dependencies.transaction });
    } catch { throw new DocumentError(DOCUMENT_ERROR_CODES.IN_USE); }
  }
  const refiled = await documentRepository.setDocumentType?.(documentId, target.type, target.year);
  if (!refiled) throw new DocumentError(DOCUMENT_ERROR_CODES.IN_USE);
  return refiled;
}
