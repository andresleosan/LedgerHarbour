import { failureFromSummary, type InvoiceReadingFailure } from "../invoices/invoice-reading";
import type { DocumentId } from "../invoices/ocr-provider";
import { MAX_RETRY_COUNT } from "../jobs/job-service";
import type { BusinessId } from "../tenancy/types";
import type { ExperienceDependencies } from "./runtime";

/** A purchase paper whose reading failed and that nobody has filled in: it has no invoice, so no other list asks for it. */
export interface UnreadPaper {
  documentId: string;
  fileName: string;
  isPhoto: boolean;
  /** When it was uploaded. */
  createdAt: string;
  /** Why, as a fixed code; null when the reader left none. */
  failure: InvoiceReadingFailure | null;
  /** Whether trying again can still read it. */
  canRetry: boolean;
}

export interface PaperReadings {
  /** Newest first. */
  unread: UnreadPaper[];
  /** Papers waiting for the reader or with it: nothing to do about them. */
  reading: number;
}

/** The papers that gave no invoice. The same three questions for one or a thousand, and only the first when none failed or waits. */
export async function paperReadings(businessId: BusinessId, deps: Pick<ExperienceDependencies, "documents" | "invoices" | "jobs">): Promise<PaperReadings> {
  const papers = (await deps.documents.listByBusinessId(businessId)).filter((document) => document.documentType === undefined && (document.status === "failed" || document.status === "processing"));
  if (papers.length === 0) return { unread: [], reading: 0 };
  const ids = papers.map((document) => document.id);
  const [read, asked] = await Promise.all([deps.invoices.listByDocumentIds(businessId, ids), deps.jobs.listByDocumentIds(businessId, ids)]);
  const withInvoice = new Set<string>(read.map((invoice) => invoice.documentId));
  const jobOf = new Map(asked.map((job) => [job.documentId as string, job]));
  const waiting = papers.filter((document) => !withInvoice.has(document.id));
  const unread = waiting.filter((document) => document.status === "failed").flatMap((document) => {
    const job = jobOf.get(document.id as DocumentId);
    const failure = failureFromSummary(job?.errorSummary);
    // The owner threw it away while it was being read: it stays in Documents and asks nothing.
    if (failure === "cancelled") return [];
    return [{
      documentId: document.id, fileName: document.originalFileName, isPhoto: document.originalMimeType.startsWith("image/"), createdAt: document.createdAt,
      failure, canRetry: (job?.retryCount ?? 0) < MAX_RETRY_COUNT,
    }];
  });
  return {
    unread: unread.sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.documentId.localeCompare(left.documentId)),
    reading: waiting.filter((document) => document.status === "processing").length,
  };
}
