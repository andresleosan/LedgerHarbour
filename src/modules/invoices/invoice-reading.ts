import { OCR_TOTAL_BUDGET_MS } from "../worker/contract";
import { workerCanPrepare } from "../worker/input";
import { WorkerJobConflictError, type WorkerJob, type WorkerJobOutcome, type WorkerQueue } from "../worker/queue";
import type { InvoiceReading } from "../worker/contract";
import type { Document, DocumentRepository } from "../documents/document-service";
import type { StorageAdapter } from "../documents/storage-adapter";
import { MAX_RETRY_COUNT, type Job, type JobRepository } from "../jobs/job-service";
import { requireCapability } from "../permissions/authorize";
import { resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { BusinessLifecycleError, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId } from "../tenancy/types";
import { createInvoiceFromOcr, InvoiceError, setDocumentState, type InvoiceRepository } from "./invoice-service";
import { IMAGE_FORMATS } from "./local-ocr-provider";
import type { DocumentId } from "./ocr-provider";
import { basicReaderAvailable } from "./tool-probe";
import { ocrResultFromReading } from "./reader-result";

/**
 * LH-082: an invoice read by the local reader without the owner's request waiting for it.
 *
 * With OCR_PROVIDER=worker and the reader on, «process» puts the paper in the reader's queue and answers at once; the
 * screen asks GET /api/documents/{id}/reading until the paper is ready or could not be read. The reader takes 1-3
 * minutes for a photo, far more than a request may wait. When the reader delivers, settleInvoiceReading writes the
 * invoice (worker/settle.ts); when it is off, expires or gives up, the paper is marked failed with a fixed reason, and the
 * owner tries again, fills it in by hand or uses the basic reader (Tesseract) if this machine has it.
 *
 * With any other OCR_PROVIDER nothing here runs: «process» reads as it always did.
 */

/** How long a queued invoice may wait for the reader, all attempts included: 15 minutes unless configured. */
export const INVOICE_READ_TIMEOUT_DEFAULT_SECONDS = 900;
const TIMEOUT_MIN_SECONDS = 10;
const TIMEOUT_MAX_SECONDS = 24 * 60 * 60;

/** INVOICE_READ_TIMEOUT_SECONDS (10 s to 24 h), or the default; anything else falls back to the default. */
export function invoiceReadTimeoutMs(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const raw = env.INVOICE_READ_TIMEOUT_SECONDS?.trim();
  const seconds = raw && /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  const valid = Number.isInteger(seconds) && seconds >= TIMEOUT_MIN_SECONDS && seconds <= TIMEOUT_MAX_SECONDS;
  return (valid ? seconds : INVOICE_READ_TIMEOUT_DEFAULT_SECONDS) * 1000;
}

/** Whether invoices go through the local reader at all. */
export function invoicesUseReader(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.OCR_PROVIDER === "worker";
}

/** Why a paper could not be read, as a fixed code the screen translates. Never the paper's content. */
export const INVOICE_READING_FAILURES = [
  /** The reader was off, or did not finish before the time ran out. */
  "reader_offline",
  /** The reader tried three times and failed each time. */
  "attempts",
  /** The reader could not make out the text. */
  "unreadable",
  /** The owner stopped the reading. */
  "cancelled",
  /** The reader was off and this machine has no basic reader (Tesseract, Poppler, ImageMagick) for this paper. */
  "basic_reader_missing",
  /** The photo needs ImageMagick to reach the reader (not a JPEG, or a JPEG of more than 50 megapixels) and this machine has none. */
  "photo_needs_converter",
  /** The reading was lost on the way (the app stopped while reading). */
  "lost",
  /** Anything else. */
  "unavailable",
] as const;
export type InvoiceReadingFailure = (typeof INVOICE_READING_FAILURES)[number];

/** The reader's failure (a WorkerFailure or a queue code) as the screen's code. */
export function invoiceFailureOf(failure: string): InvoiceReadingFailure {
  if (failure === "worker_offline" || failure === "expired") return "reader_offline";
  if (failure === "attempts" || failure === "unreadable" || failure === "cancelled") return failure;
  return "unavailable";
}

const SUMMARY_PREFIX = "reader:";

/** The reason kept on the OCR job (its error summary holds only this code). */
export function failureFromSummary(summary: string | null | undefined): InvoiceReadingFailure | null {
  if (!summary?.startsWith(SUMMARY_PREFIX)) return null;
  const code = summary.slice(SUMMARY_PREFIX.length);
  return (INVOICE_READING_FAILURES as readonly string[]).includes(code) ? code as InvoiceReadingFailure : null;
}

/** Failures that read nothing, so they do not spend one of the paper's three readings. */
const FREE_FAILURES: readonly InvoiceReadingFailure[] = ["basic_reader_missing", "photo_needs_converter", "cancelled"];

export interface InvoiceReadingDependencies {
  tenancyRepository: OnboardingRepository;
  documentRepository: DocumentRepository;
  invoices: InvoiceRepository;
  jobs: JobRepository;
  storage: StorageAdapter;
  workerQueue: WorkerQueue;
}

/**
 * Marks the paper failed with its reason, so the owner can try again or fill it in by hand. With `from`, only a paper
 * still in that state is failed, in one conditional step: false (and nothing changed) when something else moved it first.
 */
export async function failInvoiceReading(
  job: Job | null,
  documentId: string,
  failure: InvoiceReadingFailure,
  dependencies: Pick<InvoiceReadingDependencies, "documentRepository" | "jobs">,
  from?: Document["status"],
): Promise<boolean> {
  if (from) {
    if (!(await dependencies.documentRepository.setStatusIf(documentId, from, "failed"))) return false;
  } else {
    await setDocumentState(dependencies.documentRepository, documentId as DocumentId, "failed");
  }
  if (!job) return true;
  const retryCount = FREE_FAILURES.includes(failure) ? job.retryCount : Math.min(MAX_RETRY_COUNT, job.retryCount + 1);
  await dependencies.jobs.update({ ...job, status: "failed", retryCount, errorSummary: `${SUMMARY_PREFIX}${failure}`, updatedAt: new Date().toISOString() });
  return true;
}

async function bytesOf(storage: StorageAdapter, key: string): Promise<Uint8Array> {
  return new Uint8Array(await new Response(await storage.get(key)).arrayBuffer());
}

/**
 * Starts the reading of a paper whose OCR job was just queued. "queued": it waits for the reader now and the request can
 * answer. "now": read it in this request (the reader is off, or the paper is not one the reader takes) with the basic
 * reader. "photo_needs_converter": the paper is already marked failed with that reason.
 */
export async function startInvoiceReading(
  job: Job,
  document: Document,
  dependencies: InvoiceReadingDependencies,
  options: { canPrepare?: typeof workerCanPrepare } = {},
): Promise<"queued" | "now" | "photo_needs_converter"> {
  if (!invoicesUseReader() || !(await dependencies.workerQueue.online())) return "now";
  const mimeType = document.originalMimeType;
  if (mimeType !== "application/pdf" && !IMAGE_FORMATS.has(mimeType)) return "now";
  const bytes = mimeType === "application/pdf" ? new Uint8Array() : await bytesOf(dependencies.storage, document.privateObjectKey);
  if (!(await (options.canPrepare ?? workerCanPrepare)(bytes, mimeType))) {
    await failInvoiceReading(job, document.id, "photo_needs_converter", dependencies);
    return "photo_needs_converter";
  }
  const processing = await dependencies.jobs.claim(job.id);
  // Another request took it first; the paper is being read already.
  if (!processing) return "queued";
  await setDocumentState(dependencies.documentRepository, document.id as DocumentId, "processing");
  try {
    await dependencies.workerQueue.enqueue({ businessId: document.businessId, kind: "invoice_read", subjectId: document.id, ttlMs: invoiceReadTimeoutMs() });
  } catch (error) {
    // A job for this paper is already waiting: it is the same reading.
    if (error instanceof WorkerJobConflictError) return "queued";
    await failInvoiceReading(processing, document.id, "unavailable", dependencies);
    throw error;
  }
  return "queued";
}

/**
 * LH-082: what an invoice_read job's end does to its paper, before the queue closes the job (the queue lets only one end
 * of a job get here). A paper no longer being read (the owner stopped it, or it was read another way) is left as it is: a
 * late answer brings nothing back. Every change to the paper is conditional on its state, so the owner's «stop» and this
 * end cannot both win: the paper leaves "processing" once, to "failed" or to "needs_review" before its invoice is written,
 * and from then on it can no longer be stopped. A write that fails throws, so the job stays taken and the answer is not lost.
 */
export async function settleInvoiceReading(job: WorkerJob, outcome: WorkerJobOutcome, dependencies: Omit<InvoiceReadingDependencies, "storage" | "workerQueue">): Promise<void> {
  if (job.kind !== "invoice_read") return;
  const documents = dependencies.documentRepository;
  const document = await documents.findById(job.subjectId);
  if (!document || document.businessId !== job.businessId || document.status !== "processing") return;
  if (await dependencies.invoices.findByDocumentId(document.id as DocumentId)) return;
  const ocrJob = await dependencies.jobs.findByDocumentId(document.id as DocumentId);
  if (!outcome.ok) {
    // Only the code, never the paper.
    console.warn("local reader gave no invoice reading", outcome.failure);
    await failInvoiceReading(ocrJob, document.id, invoiceFailureOf(outcome.failure), dependencies, "processing");
    return;
  }
  try {
    await requireBusinessOperational(dependencies.tenancyRepository, document.businessId);
  } catch (error) {
    if (!(error instanceof BusinessLifecycleError)) throw error;
    await failInvoiceReading(ocrJob, document.id, "unavailable", dependencies, "processing");
    return;
  }
  // Taken from the owner's hands before anything is written: when the owner stopped it first, this finds it moved.
  if (!(await documents.setStatusIf(document.id, "processing", "needs_review"))) return;
  let invoiceState: "approved" | "needs_review";
  try {
    // The queue has checked the output against the contract.
    const invoice = await createInvoiceFromOcr(document.businessId, document.id as DocumentId, ocrResultFromReading(outcome.output as InvoiceReading), {
      tenancyRepository: dependencies.tenancyRepository,
      documentRepository: documents,
      invoices: dependencies.invoices,
    });
    invoiceState = invoice.reviewState === "approved" ? "approved" : "needs_review";
  } catch (error) {
    // A reading the invoice rules refuse will be refused the same way next time.
    if (error instanceof InvoiceError) {
      await failInvoiceReading(ocrJob, document.id, "unavailable", dependencies, "needs_review");
      return;
    }
    // Given back as it was, so the job can be settled again.
    await documents.setStatusIf(document.id, "needs_review", "processing").catch(() => null);
    throw error;
  }
  if (invoiceState === "approved") await documents.setStatusIf(document.id, "needs_review", "approved");
  if (ocrJob) await dependencies.jobs.update({ ...ocrJob, status: "completed", errorSummary: null, updatedAt: new Date().toISOString() });
}

/** Where the reading of one paper stands, for the screens that wait on it. */
export interface InvoiceReadingView {
  /**
   * "queued" / "reading": waiting for, or being read by, the local reader. "basic": being read by the basic reader in
   * another request. "ready": the invoice exists. "failed": not read (see `failure`). "idle": never sent to be read.
   */
  state: "queued" | "reading" | "basic" | "ready" | "failed" | "idle";
  readerOnline: boolean;
  invoiceId: string | null;
  failure: InvoiceReadingFailure | null;
  /** Whether trying again can still read it (three readings at most). */
  canRetry: boolean;
  /** Whether this machine has the basic reader for this paper, so the owner can be offered it. */
  basicReader: boolean;
  /** When a queued paper stops waiting. */
  expiresAt: string | null;
  /** How many of the reader's jobs go before a queued paper (any business's: only the number); null otherwise. */
  ahead: number | null;
}

export const INVOICE_READING_ERROR_CODES = {
  DOCUMENT_NOT_FOUND: "DOCUMENT_NOT_FOUND",
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  /** Only a paper waiting for, or being read by, the local reader can be stopped. */
  READING_NOT_CANCELLABLE: "READING_NOT_CANCELLABLE",
} as const;
export type InvoiceReadingErrorCode = (typeof INVOICE_READING_ERROR_CODES)[keyof typeof INVOICE_READING_ERROR_CODES];

export class InvoiceReadingError extends Error {
  readonly name = "InvoiceReadingError";
  constructor(readonly code: InvoiceReadingErrorCode) {
    super(code);
  }
}

async function authorizedDocument(documentId: string, actor: OnboardingActor, capability: "read_finance" | "edit_finance", dependencies: Pick<InvoiceReadingDependencies, "tenancyRepository" | "documentRepository">): Promise<Document> {
  const document = typeof documentId === "string" && documentId.trim() ? await dependencies.documentRepository.findById(documentId) : null;
  // Another business's paper and a missing one answer the same.
  if (!document || document.documentType !== undefined) throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.DOCUMENT_NOT_FOUND);
  try {
    const actorId = await resolveOnboardingActor(dependencies.tenancyRepository, actor);
    const membership = await createTenantContext(dependencies.tenancyRepository).getMembership(actorId, document.businessId as BusinessId);
    if (!membership) throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.DOCUMENT_NOT_FOUND);
    requireCapability(membership, capability);
    await requireBusinessOperational(dependencies.tenancyRepository, document.businessId);
  } catch (error) {
    if (error instanceof InvoiceReadingError) throw error;
    throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  }
  return document;
}

/** A paper "processing" with no reader job and an OCR job untouched for this long was dropped on the way. */
const LOST_AFTER_MS = OCR_TOTAL_BUDGET_MS + 60_000;

async function viewOf(document: Document, dependencies: InvoiceReadingDependencies, probe: typeof basicReaderAvailable): Promise<InvoiceReadingView> {
  const queue = dependencies.workerQueue;
  const readerOnline = invoicesUseReader() && (await queue.online());
  const base = { readerOnline, invoiceId: null, failure: null, canRetry: false, basicReader: false, expiresAt: null, ahead: null };
  const invoice = await dependencies.invoices.findByDocumentId(document.id as DocumentId);
  if (invoice) return { ...base, state: "ready", invoiceId: invoice.id };
  const active = invoicesUseReader() ? await queue.activeFor("invoice_read", document.id) : null;
  if (active?.status === "claimed") return { ...base, state: "reading", expiresAt: active.expiresAt };
  if (active) return { ...base, state: "queued", expiresAt: active.expiresAt, ahead: await queue.aheadOf(active) };
  let job = await dependencies.jobs.findByDocumentId(document.id as DocumentId);
  let status = document.status;
  if (status === "processing") {
    if (!job || job.status !== "processing" || Date.now() - Date.parse(job.updatedAt) < LOST_AFTER_MS) return { ...base, state: "basic" };
    await failInvoiceReading(job, document.id, "lost", dependencies, "processing");
    job = await dependencies.jobs.findByDocumentId(document.id as DocumentId);
    status = "failed";
  }
  const canRetry = (job?.retryCount ?? 0) < MAX_RETRY_COUNT;
  if (status !== "failed") return { ...base, state: "idle", canRetry: true, basicReader: await probe(document.originalMimeType) };
  return {
    ...base,
    state: "failed",
    failure: failureFromSummary(job?.errorSummary) ?? "unavailable",
    canRetry,
    basicReader: canRetry && await probe(document.originalMimeType),
  };
}

/** Where the reading of a paper stands. Ends first the reader's jobs whose time ran out, which may settle this one. */
export async function getInvoiceReading(documentId: string, actor: OnboardingActor, dependencies: InvoiceReadingDependencies, probe: typeof basicReaderAvailable = basicReaderAvailable): Promise<InvoiceReadingView> {
  const document = await authorizedDocument(documentId, actor, "read_finance", dependencies);
  if (invoicesUseReader()) await dependencies.workerQueue.sweep();
  return viewOf((await dependencies.documentRepository.findById(document.id)) ?? document, dependencies, probe);
}

/**
 * The owner stops a paper waiting for, or being read by, the local reader. The paper is marked failed first, in one
 * conditional step from "processing", so an answer the reader delivers afterwards finds it no longer being read and brings
 * nothing back; then its job is cancelled. When the answer got there first (the paper already left "processing"), the
 * paper is no longer the owner's to stop.
 */
export async function cancelInvoiceReading(documentId: string, actor: OnboardingActor, dependencies: InvoiceReadingDependencies, probe: typeof basicReaderAvailable = basicReaderAvailable): Promise<InvoiceReadingView> {
  const document = await authorizedDocument(documentId, actor, "edit_finance", dependencies);
  const active = invoicesUseReader() ? await dependencies.workerQueue.activeFor("invoice_read", document.id) : null;
  if (!active || document.status !== "processing") throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.READING_NOT_CANCELLABLE);
  const job = await dependencies.jobs.findByDocumentId(document.id as DocumentId);
  if (!(await failInvoiceReading(job, document.id, "cancelled", dependencies, "processing"))) {
    throw new InvoiceReadingError(INVOICE_READING_ERROR_CODES.READING_NOT_CANCELLABLE);
  }
  await dependencies.workerQueue.cancel("invoice_read", document.id);
  return viewOf((await dependencies.documentRepository.findById(document.id)) ?? document, dependencies, probe);
}
