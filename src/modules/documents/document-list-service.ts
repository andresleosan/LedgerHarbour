import { requireCapability } from "../permissions/authorize";
import { resolveDefaultDocumentRepository, resolveDefaultInvoiceRepository, type InvoiceRepository } from "../invoices/invoice-service";
import { MAX_RETRY_COUNT, resolveDefaultJobRepository, type JobRepository } from "../jobs/job-service";
import { isIsoDate } from "../shared/iso-date";
import { requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId } from "../tenancy/types";
import { discardedInvoice } from "./existing-papers";
import { mapBoundaryError, toSafeDocument, type DocumentRepository, type SafeDocumentDto } from "./document-service";

export interface DocumentListItem extends SafeDocumentDto {
  invoiceId: string | null;
  /** What was read on it, so the list can name it: the supplier, and the total with its currency. */
  supplier: string | null;
  total: string | null;
  currencyReference: string | null;
  /** It can be sent to be read: its reading failed with tries left, or it was stored and never sent. */
  canRetry: boolean;
  /** The date printed on it, once read. */
  paperDate: string | null;
  /** Read, and then thrown away by the owner. */
  discarded: boolean;
  /** Approved, and cancelled afterwards: it is not in the books. */
  voided: boolean;
}

export interface DocumentListDependencies {
  tenancyRepository?: OnboardingRepository;
  documentRepository?: DocumentRepository;
  invoices?: InvoiceRepository;
  jobs?: JobRepository;
}

export async function listDocuments(businessId: BusinessId, actor: OnboardingActor, dependencies: DocumentListDependencies = {}): Promise<DocumentListItem[]> {
  const tenancy = dependencies.tenancyRepository ?? defaultOnboardingRepository;
  const documents = dependencies.documentRepository ?? resolveDefaultDocumentRepository();
  const invoices = dependencies.invoices ?? resolveDefaultInvoiceRepository();
  const jobs = dependencies.jobs ?? resolveDefaultJobRepository();
  const actorId = await resolveOnboardingActor(tenancy, actor);
  try {
    const membership = await createTenantContext(tenancy).requireBusinessAccess(actorId, businessId);
    requireCapability(membership, "read_finance");
    await requireBusinessOperational(tenancy, businessId);
  } catch (error) {
    throw mapBoundaryError(error);
  }

  // Other documents (loan agreements, licences…) are stored, never read, and listed on their own.
  const rows = (await documents.listByBusinessId(businessId)).filter((document) => document.documentType === undefined);
  rows.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const ids = rows.map((document) => document.id);
  const [read, asked] = await Promise.all([invoices.listByDocumentIds(businessId, ids), jobs.listByDocumentIds(businessId, ids)]);
  const invoiceOf = new Map(read.map((invoice) => [invoice.documentId as string, invoice]));
  const jobOf = new Map(asked.map((job) => [job.documentId as string, job]));
  return rows.map((document) => {
    const invoice = invoiceOf.get(document.id);
    return {
      ...toSafeDocument(document),
      invoiceId: invoice?.id ?? null,
      supplier: invoice?.supplier ?? null,
      total: invoice?.total ?? null,
      currencyReference: invoice?.currencyReference ?? null,
      canRetry: (document.status === "failed" || document.status === "uploaded") && !invoice && (jobOf.get(document.id)?.retryCount ?? 0) < MAX_RETRY_COUNT,
      paperDate: isIsoDate(invoice?.invoiceDate) ? invoice.invoiceDate : null,
      discarded: discardedInvoice(invoice),
      voided: Boolean(invoice?.voidedAt) && invoice?.reviewState === "approved",
    };
  });
}
