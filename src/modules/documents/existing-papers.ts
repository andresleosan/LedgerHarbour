import type { StatementReadingRepository } from "../bank/reading-repository";
import type { Invoice, InvoiceRepository } from "../invoices/invoice-service";
import type { BusinessId } from "../tenancy/types";
import type { Document, DocumentRepository } from "./document-service";

/** A paper the business already has, with what the screen needs to take the owner to it. */
export interface ExistingPaper {
  checksum: string;
  documentId: string;
  /** Null for a purchase. */
  documentType: string | null;
  fileName: string;
  status: Document["status"];
  uploadedAt: string;
  invoiceId: string | null;
  statementReadingId: string | null;
  /** Its invoice was discarded: POST /api/documents/{id}/as-invoice brings it back. */
  discarded: boolean;
  /** Its invoice was approved and then voided: the same request brings it back to review. */
  voided: boolean;
  /** Its reading failed, or a statement's was dropped: uploading it again is allowed and reads it again. */
  replaceable: boolean;
}

export interface ExistingPapersDependencies {
  documentRepository: DocumentRepository;
  invoices: InvoiceRepository;
  readings: StatementReadingRepository;
}

/** Thrown away by the owner before it reached the books. */
export function discardedInvoice(invoice: Pick<Invoice, "voidedAt" | "reviewState"> | null | undefined): boolean {
  return Boolean(invoice?.voidedAt) && invoice?.reviewState !== "approved";
}

/** Which of these files the business already has, by their SHA-256. The caller has checked who asks. */
export async function existingPapers(businessId: BusinessId, checksums: readonly string[], dependencies: ExistingPapersDependencies): Promise<ExistingPaper[]> {
  const documents = await dependencies.documentRepository.listByChecksums(businessId, checksums);
  const invoices = new Map((await dependencies.invoices.listByDocumentIds(businessId, documents.map((document) => document.id))).map((invoice) => [invoice.documentId as string, invoice]));
  return Promise.all(documents.map(async (document) => {
    const statement = document.documentType === "bank_statement";
    const statementReadingId = statement ? (await dependencies.readings.findLiveByHash(businessId, document.checksum))?.id ?? null : null;
    return {
      checksum: document.checksum,
      documentId: document.id,
      documentType: document.documentType ?? null,
      fileName: document.originalFileName,
      status: document.status,
      uploadedAt: document.createdAt,
      invoiceId: invoices.get(document.id)?.id ?? null,
      discarded: !document.documentType && discardedInvoice(invoices.get(document.id)),
      voided: !document.documentType && Boolean(invoices.get(document.id)?.voidedAt) && !discardedInvoice(invoices.get(document.id)),
      statementReadingId,
      replaceable: statement ? statementReadingId === null : document.status === "failed",
    };
  }));
}
