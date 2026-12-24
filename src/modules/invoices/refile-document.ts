import type { StatementReadingRepository } from "../bank/reading-repository";
import { discardStatementReading, type StatementPdfDependencies } from "../bank/statement-pdf";
import { DOCUMENT_ERROR_CODES, DocumentError, mapBoundaryError, type Document, type OtherDocumentType } from "../documents/document-service";
import { requireCapability } from "../permissions/authorize";
import { resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import { requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { createTenantContext } from "../tenancy/tenant-context";
import { MAX_RETRY_COUNT } from "../jobs/job-service";
import { discardInvoice, restoreInvoice } from "./invoice-payment-service";
import { cancelInvoiceReading, type InvoiceReadingDependencies } from "./invoice-reading";
import { correctInvoice, type CorrectInvoiceDependencies } from "./correct-invoice";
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

type RefileDependencies = InvoiceReadingDependencies & Pick<InvoiceDependencies, "transaction"> & { corrections?: CorrectInvoiceDependencies; statements: StatementPdfDependencies & { readings: StatementReadingRepository } };

const inUse = () => new DocumentError(DOCUMENT_ERROR_CODES.IN_USE);

/** Takes a paper out of its kind, so it is a purchase again; a statement whose lines are in the bank, or are going in, stays. */
async function withoutType(document: Document, actor: OnboardingActor, dependencies: RefileDependencies): Promise<Document> {
  const type = document.documentType;
  if (type === undefined) return document;
  if (type === "bank_statement") {
    const live = await dependencies.statements.readings.findLiveByHash(document.businessId, document.checksum);
    if (live) {
      // Refused by itself when the statement is confirmed or being confirmed.
      try { await discardStatementReading(document.businessId, live.id, actor, dependencies.statements); } catch { throw inUse(); }
    }
  }
  const cleared = await dependencies.documentRepository.clearDocumentType?.(document.id, type);
  if (!cleared) throw inUse();
  return cleared;
}

/**
 * The owner says that a paper kept as something else (a statement, a licence…) is an invoice: it becomes a purchase, to be
 * read as one. When it was read before, that invoice comes back to review, since a paper has only one. One that used up its
 * readings is failed again, to be filled in by hand; so is any whose reading had failed when this only takes back a tap
 * (`asItWas`). The books point at a confirmed statement, so that one stays.
 */
export async function refileAsInvoice(documentId: string, actor: OnboardingActor, dependencies: RefileDependencies, asItWas = false): Promise<Document> {
  const { tenancyRepository, documentRepository, invoices, jobs, transaction } = dependencies;
  const { document, actorId } = await editableDocument(documentId, actor, dependencies);
  const paper = await withoutType(document, actor, dependencies);
  const invoice = await invoices.findByDocumentId(documentId as DocumentId);
  // Voided after its approval: nothing of it is left in the books, so it can be reviewed and approved again.
  if (invoice?.voidedAt && invoice.reviewState === "approved" && dependencies.corrections) {
    try { await correctInvoice(invoice.id, actorId, dependencies.corrections); } catch { throw inUse(); }
    return (await documentRepository.findById(documentId)) ?? paper;
  }
  if (invoice?.voidedAt && invoice.reviewState !== "approved") {
    try { await restoreInvoice(invoice.id, actorId, { tenancyRepository, documentRepository, invoices, transaction }); } catch { throw inUse(); }
    return (await documentRepository.setStatus(documentId, "needs_review")) ?? paper;
  }
  if (invoice || paper.status !== "uploaded") return paper;
  const job = await jobs.findByDocumentId(documentId as DocumentId);
  if (job?.status !== "failed" || (job.retryCount < MAX_RETRY_COUNT && !asItWas)) return paper;
  return (await documentRepository.setStatus(documentId, "failed")) ?? paper;
}

/**
 * The owner says that a paper is something else than what it was taken for (a bank statement, a licence…): its reading is
 * stopped, its unapproved invoice is discarded with its usual audit, and the file is kept as that kind of paper. One whose
 * invoice was ever approved, or a confirmed statement, stays as it is: the books point at it.
 */
export async function refileDocument(documentId: string, target: { type: OtherDocumentType; year: number }, actor: OnboardingActor, dependencies: RefileDependencies): Promise<Document> {
  const { tenancyRepository, documentRepository, invoices } = dependencies;
  const { document, actorId } = await editableDocument(documentId, actor, dependencies);
  if (document.documentType === target.type) return document;
  await withoutType(document, actor, dependencies);
  if (document.status === "processing") {
    try { await cancelInvoiceReading(documentId, actorId, dependencies); } catch { throw inUse(); }
  }
  const invoice = await invoices.findByDocumentId(documentId as DocumentId);
  if (invoice?.reviewState === "approved") throw inUse();
  if (invoice) {
    try {
      await discardInvoice(invoice.id, actorId, { tenancyRepository, documentRepository, invoices, transaction: dependencies.transaction });
    } catch { throw inUse(); }
  }
  const refiled = await documentRepository.setDocumentType?.(documentId, target.type, target.year);
  if (!refiled) throw inUse();
  return refiled;
}
