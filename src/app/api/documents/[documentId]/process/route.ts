import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { asJobError, JobError, JOB_ERROR_CODES, MAX_RETRY_COUNT, queueOcr } from "../../../../../modules/jobs/job-service";
import { processOcrJob } from "../../../../../modules/jobs/ocr-worker";
import { cancelInvoiceReading, failInvoiceReading, getInvoiceReading, invoicesUseReader, startInvoiceReading } from "../../../../../modules/invoices/invoice-reading";
import { invoiceReadingDependencies } from "../../../../../modules/invoices/reading-route-support";
import { readerTakesPapers } from "../../../../../modules/invoices/uploaded-invoice";
import { LocalOcrProvider } from "../../../../../modules/invoices/local-ocr-provider";
import type { DocumentId } from "../../../../../modules/invoices/ocr-provider";
import { basicReaderAvailable } from "../../../../../modules/invoices/tool-probe";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { authenticatedRateLimitResponse, enforceAuthenticatedRateLimit, rateLimitedResponse } from "../../../../../modules/security/authenticated-rate-limit";
import {
  AUTHENTICATED_RATE_LIMIT_ERROR_CODE,
  AUTHENTICATED_RATE_LIMIT_UNAVAILABLE_ERROR_CODE,
  AuthenticatedRateLimitError,
  AuthenticatedRateLimitUnavailableError,
} from "../../../../../modules/security/rate-limit-errors";

type RouteContext = { params: Promise<{ documentId: string }> };
/** LH-082: with the local reader, `{ "reader": "basic" }` asks for the basic reader (Tesseract) instead. */
const requestSchema = z.object({ reader: z.literal("basic").optional() }).strict();

const BASIC_READER_MISSING = { code: "BASIC_READER_MISSING", message: "The local reader is off and the basic reader is not installed here." };

function errorResponse(unknownError: unknown): NextResponse {
  const refused = unknownError as { name?: unknown; code?: unknown } | null;
  if (refused?.name === "InvoiceReadingError") {
    const status = refused.code === "DOCUMENT_NOT_FOUND" ? 404 : refused.code === "BUSINESS_ACCESS_DENIED" ? 403 : 409;
    return NextResponse.json({ error: { code: refused.code, message: "The reading could not be changed." } }, { status });
  }
  const error = asJobError(unknownError);
  if (error) {
    const status = error.code === JOB_ERROR_CODES.DOCUMENT_NOT_FOUND || error.code === JOB_ERROR_CODES.JOB_NOT_FOUND ? 404 :
      error.code === JOB_ERROR_CODES.BUSINESS_ACCESS_DENIED || error.code === JOB_ERROR_CODES.INACTIVE_BUSINESS ? 403 :
      error.code === JOB_ERROR_CODES.OCR_JOB_CONFLICT || error.code === JOB_ERROR_CODES.OCR_RETRIES_EXHAUSTED ? 409 : 400;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  return NextResponse.json({ error: { code: "OCR_PROCESSING_FAILED", message: "The OCR request could not be processed." } }, { status: 500 });
}

export async function POST(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  try {
    await enforceAuthenticatedRateLimit("ocr-process", identity.providerUserId, request.headers);
  } catch (error) {
    if (error instanceof AuthenticatedRateLimitError || (error as { code?: unknown })?.code === AUTHENTICATED_RATE_LIMIT_ERROR_CODE) {
      return rateLimitedResponse((error as { resetAt?: unknown }).resetAt);
    }
    if (error instanceof AuthenticatedRateLimitUnavailableError || (error as { code?: unknown })?.code === AUTHENTICATED_RATE_LIMIT_UNAVAILABLE_ERROR_CODE) {
      return NextResponse.json({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "OCR protection is temporarily unavailable." } }, { status: 503 });
    }
    return NextResponse.json({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "OCR protection is temporarily unavailable." } }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: { code: JOB_ERROR_CODES.INVALID_JOB_REQUEST, message: "The OCR job request is invalid." } }, { status: 400 });
  }
  const parsed = requestSchema.safeParse(body);
  // Only the local reader has a basic reader to choose instead; every other reader takes `{}` as before.
  if (!parsed.success || (parsed.data.reader !== undefined && !invoicesUseReader())) {
    return NextResponse.json({ error: { code: JOB_ERROR_CODES.INVALID_JOB_REQUEST, message: "The OCR job request is invalid." } }, { status: 400 });
  }
  const askedForBasic = parsed.data.reader === "basic";

  try {
    const { documentId } = await context.params;
    const persistence = getPersistenceContext();
    // A stored paper that is not a purchase document (a loan agreement…) is never read.
    const document = await persistence.documentRepository.findById(documentId);
    if (document?.documentType) {
      return NextResponse.json({ error: { code: "NOT_A_PURCHASE_DOCUMENT", message: "This document is stored for reference and is not read." } }, { status: 400 });
    }
    const readingDependencies = invoiceReadingDependencies();
    const waiting = invoicesUseReader() && document ? await persistence.workerQueue.activeFor("invoice_read", documentId) : null;
    if (waiting) {
      // Asking again for a paper already in the queue or being read changes nothing; this also refuses whoever may not see it.
      const reading = await getInvoiceReading(documentId, identity, readingDependencies);
      if (!askedForBasic || waiting.status !== "queued") return NextResponse.json({ job: await persistence.jobRepository.findByDocumentId(documentId as DocumentId), reading }, { status: 202 });
      if (!(await basicReaderAvailable(document!.originalMimeType))) return NextResponse.json({ error: BASIC_READER_MISSING }, { status: 503 });
    }
    // Read inside this request, it keeps a processor of the server busy.
    if (askedForBasic || !(await readerTakesPapers(readingDependencies))) {
      const limited = await authenticatedRateLimitResponse("ocr-in-request", request, identity);
      if (limited) return limited;
    }
    // The owner will not wait for the reader: the paper leaves its queue and is read here.
    if (waiting) await cancelInvoiceReading(documentId, identity, readingDependencies);
    const job = await queueOcr(documentId as DocumentId, identity, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      jobs: persistence.jobRepository,
      invoices: persistence.invoiceRepository,
    });
    if (job.status === "processing") {
      return errorResponse(new JobError(JOB_ERROR_CODES.OCR_JOB_CONFLICT));
    }
    let ocrProvider: LocalOcrProvider | undefined;
    if (invoicesUseReader() && document) {
      // LH-082: with the reader on, the paper waits in its queue and this request answers now; the screen asks
      // GET /api/documents/{id}/reading until it is read.
      const start = askedForBasic ? "now" : await startInvoiceReading(job, document, readingDependencies);
      if (start === "queued") {
        return NextResponse.json({ job: await persistence.jobRepository.findById(job.id), reading: await getInvoiceReading(document.id, identity, readingDependencies) }, { status: 202 });
      }
      if (start === "photo_needs_converter") {
        return NextResponse.json({ error: { code: "PHOTO_NEEDS_CONVERTER", message: "This photo cannot be prepared for the reader on this server." } }, { status: 422 });
      }
      // The reader is off (or the owner asked for the basic reader): Tesseract reads it now, if this machine has it.
      if (!(await basicReaderAvailable(document.originalMimeType))) {
        await failInvoiceReading(job, document.id, "basic_reader_missing", readingDependencies);
        return NextResponse.json({ error: BASIC_READER_MISSING }, { status: 503 });
      }
      ocrProvider = new LocalOcrProvider();
    }
    await processOcrJob(job.id, {
      ...(ocrProvider ? { ocrProvider } : {}),
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      jobs: persistence.jobRepository,
      invoices: persistence.invoiceRepository,
      storage: persistence.storage,
    });
    const finalJob = await persistence.jobRepository.findById(job.id);
    if (!finalJob) return errorResponse(new JobError(JOB_ERROR_CODES.JOB_NOT_FOUND));
    if (finalJob.status === "failed") {
      // What the basic reader cannot read, the local one may: it spends one of the paper's readings, not all of them.
      if (ocrProvider) await persistence.jobRepository.update({ ...finalJob, retryCount: Math.min(MAX_RETRY_COUNT, job.retryCount + 1) });
      return NextResponse.json({ error: { code: "OCR_PROCESSING_FAILED", message: "The OCR request could not be processed." } }, { status: 502 });
    }
    return NextResponse.json({ job: finalJob }, { status: 202 });
  } catch (error) {
    return errorResponse(error);
  }
}
