import type { ReadLine } from "../purchases/lines";
import { LOCAL_READ_CONFIDENCE, type InvoiceReading } from "../worker/contract";
import { INVOICE_WAIT_MS, OCR_TOTAL_BUDGET_MS, WorkerJobConflictError, type WorkerJob, type WorkerQueue } from "../worker/queue";
import { OCR_FIELD_NAMES, type OcrConfidenceData, type OcrInput, type OcrProvider, type OcrResult } from "./ocr-provider";

/** L10: what the local reader copies is never trusted enough to skip the owner's check (the parser asks for 0.8). */
export { LOCAL_READ_CONFIDENCE };

/** The files the reader takes, as the contract lists them; anything else goes straight to the fallback. */
const READER_TYPES = new Set(["application/pdf", "image/jpeg"]);

/** The reader's answer as the app's OCR result: every field it found at 0.79, a missing field or one with a warning at 0. */
export function ocrResultFromReading(reading: InvoiceReading): OcrResult {
  const warned = new Set(reading.warnings.map((warning) => warning.field));
  const fields = { ...reading.fields, expenseCategoryReference: null, notes: null };
  const confidence = Object.fromEntries(
    OCR_FIELD_NAMES.map((field) => [field, fields[field] !== null && !warned.has(field) ? LOCAL_READ_CONFIDENCE : 0]),
  ) as OcrConfidenceData;
  const lines: ReadLine[] = reading.lines.map((line) => ({
    description: line.description, quantity: line.quantity, net: line.net, gst: line.gst, confidence: LOCAL_READ_CONFIDENCE,
  }));
  const gst = reading.supplierGstNumber?.trim() || null;
  return {
    fields,
    confidence,
    lines,
    ...(gst ? { supplierGstNumber: { value: gst, confidence: warned.has("supplierGstNumber") ? 0 : LOCAL_READ_CONFIDENCE } } : {}),
    warnings: reading.warnings.map(({ field, code }) => ({ field, code })),
  };
}

/**
 * LH-082: an invoice read by the local reader when it is on, waiting at most INVOICE_WAIT_MS; otherwise, or when it
 * fails, by the fallback (Tesseract) in what is left of OCR_TOTAL_BUDGET_MS, so the request never runs longer than before.
 */
export class WorkerOcrProvider implements OcrProvider {
  constructor(
    private readonly queue: WorkerQueue,
    private readonly fallback: OcrProvider,
    private readonly now: () => number = Date.now,
  ) {}

  async extract(input: OcrInput): Promise<OcrResult> {
    const startedAt = this.now();
    if (!input.businessId || !READER_TYPES.has(input.mimeType) || !this.queue.online()) return this.fallback.extract(input);
    const job = await this.jobFor(input.businessId, input.documentId);
    const outcome = job ? await this.queue.waitFor(job.id, INVOICE_WAIT_MS) : { ok: false as const, failure: "missing" };
    if (outcome.ok) return ocrResultFromReading(outcome.output as InvoiceReading);
    // Only the code, never the document.
    console.warn("local reader gave no invoice reading", outcome.failure);
    return this.fallback.extract({ ...input, deadlineAt: startedAt + OCR_TOTAL_BUDGET_MS });
  }

  /** A new job for the document, or the one already waiting for it (a second request for the same document). */
  private async jobFor(businessId: string, documentId: string): Promise<WorkerJob | null> {
    try {
      return await this.queue.enqueue({ businessId, kind: "invoice_read", subjectId: documentId, ttlMs: INVOICE_WAIT_MS });
    } catch (error) {
      if (!(error instanceof WorkerJobConflictError)) throw error;
      return this.queue.activeFor("invoice_read", documentId);
    }
  }
}
