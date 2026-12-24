import type { Document } from "../documents/document-service";
import { queueOcr } from "../jobs/job-service";
import type { OnboardingActor } from "../tenancy/business-service";
import { getInvoiceReading, invoicesUseReader, READER_EXPECTED_BACK_MS, startInvoiceReading, type InvoiceReadingDependencies, type InvoiceReadingView } from "./invoice-reading";
import type { DocumentId } from "./ocr-provider";

/** Whether a paper sent to be read now goes to the local reader's queue, and not to be read inside the request. */
export async function readerTakesPapers(dependencies: Pick<InvoiceReadingDependencies, "workerQueue">): Promise<boolean> {
  return invoicesUseReader() && await dependencies.workerQueue.heardWithin(READER_EXPECTED_BACK_MS);
}

/**
 * LH-082: a purchase just stored goes to the reader's queue in the same request, so a phone locked in the middle of a batch
 * leaves nothing stored and never read. With no reader to take it, it stays "idle" and the screen asks for the basic one.
 * The paper is already safe: a failure here is never the upload's.
 */
export async function startUploadedReading(document: Document, actor: OnboardingActor, dependencies: InvoiceReadingDependencies): Promise<InvoiceReadingView> {
  try {
    if (document.status === "uploaded" && await readerTakesPapers(dependencies)) {
      const job = await queueOcr(document.id as DocumentId, actor, dependencies);
      if (job.status === "queued") await startInvoiceReading(job, document, dependencies);
    }
  } catch (error) {
    // Only the error's name, never the paper.
    console.warn("uploaded paper was not queued", (error as Error)?.name ?? "error");
  }
  try {
    return await getInvoiceReading(document.id, actor, dependencies);
  } catch {
    return { state: "idle", readerOnline: false, invoiceId: null, failure: null, canRetry: true, basicReader: false, expiresAt: null, ahead: null, autoApproved: false };
  }
}
