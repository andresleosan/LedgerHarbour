import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { asJobError, JobError, JOB_ERROR_CODES, queueOcr } from "../../../../../modules/jobs/job-service";
import { processOcrJob } from "../../../../../modules/jobs/ocr-worker";
import { failInvoiceReading, invoicesUseReader, startInvoiceReading } from "../../../../../modules/invoices/invoice-reading";
import { LocalOcrProvider } from "../../../../../modules/invoices/local-ocr-provider";
import type { DocumentId } from "../../../../../modules/invoices/ocr-provider";
import { basicReaderAvailable } from "../../../../../modules/invoices/tool-probe";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { enforceAuthenticatedRateLimit } from "../../../../../modules/security/authenticated-rate-limit";
import {
  AUTHENTICATED_RATE_LIMIT_ERROR_CODE,
  AUTHENTICATED_RATE_LIMIT_UNAVAILABLE_ERROR_CODE,
  AuthenticatedRateLimitError,
  AuthenticatedRateLimitUnavailableError,
} from "../../../../../modules/security/rate-limit-errors";

type RouteContext = { params: Promise<{ documentId: string }> };
/** LH-082: with the local reader, `{ "reader": "basic" }` asks for the basic reader (Tesseract) instead. */
const requestSchema = z.object({ reader: z.literal("basic").optional() }).strict();

function errorResponse(unknownError: unknown): NextResponse {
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
      return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Too many requests." } }, { status: 429 });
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
      const readingDependencies = {
        tenancyRepository: persistence.tenancyRepository,
        documentRepository: persistence.documentRepository,
        invoices: persistence.invoiceRepository,
        jobs: persistence.jobRepository,
        storage: persistence.storage,
        workerQueue: persistence.workerQueue,
      };
      // LH-082: with the reader on, the paper waits in its queue and this request answers now; the screen asks
      // GET /api/documents/{id}/reading until it is read.
      const start = askedForBasic ? "now" : await startInvoiceReading(job, document, readingDependencies);
      if (start === "queued") {
        return NextResponse.json({ job: await persistence.jobRepository.findById(job.id), reading: { state: "queued" } }, { status: 202 });
      }
      if (start === "photo_needs_converter") {
        return NextResponse.json({ error: { code: "PHOTO_NEEDS_CONVERTER", message: "This photo cannot be prepared for the reader on this server." } }, { status: 422 });
      }
      // The reader is off (or the owner asked for the basic reader): Tesseract reads it now, if this machine has it.
      if (!(await basicReaderAvailable(document.originalMimeType))) {
        await failInvoiceReading(job, document.id, "basic_reader_missing", readingDependencies);
        return NextResponse.json({ error: { code: "BASIC_READER_MISSING", message: "The local reader is off and the basic reader is not installed here." } }, { status: 503 });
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
      // LH-082: with OCR_PROVIDER=worker the invoice goes through this context's reader queue.
      workerQueue: persistence.workerQueue,
    });
    const finalJob = await persistence.jobRepository.findById(job.id);
    if (!finalJob) return errorResponse(new JobError(JOB_ERROR_CODES.JOB_NOT_FOUND));
    if (finalJob.status === "failed") {
      return NextResponse.json({ error: { code: "OCR_PROCESSING_FAILED", message: "The OCR request could not be processed." } }, { status: 502 });
    }
    return NextResponse.json({ job: finalJob }, { status: 202 });
  } catch (error) {
    return errorResponse(error);
  }
}
