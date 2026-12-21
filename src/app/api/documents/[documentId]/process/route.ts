import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { asJobError, JobError, JOB_ERROR_CODES, queueOcr } from "../../../../../modules/jobs/job-service";
import { processOcrJob } from "../../../../../modules/jobs/ocr-worker";
import type { DocumentId } from "../../../../../modules/invoices/ocr-provider";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { enforceAuthenticatedRateLimit } from "../../../../../modules/security/authenticated-rate-limit";
import {
  AUTHENTICATED_RATE_LIMIT_ERROR_CODE,
  AUTHENTICATED_RATE_LIMIT_UNAVAILABLE_ERROR_CODE,
  AuthenticatedRateLimitError,
  AuthenticatedRateLimitUnavailableError,
} from "../../../../../modules/security/rate-limit-errors";

type RouteContext = { params: Promise<{ documentId: string }> };
const requestSchema = z.object({}).strict();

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
  if (!requestSchema.safeParse(body).success) {
    return NextResponse.json({ error: { code: JOB_ERROR_CODES.INVALID_JOB_REQUEST, message: "The OCR job request is invalid." } }, { status: 400 });
  }

  try {
    const { documentId } = await context.params;
    const persistence = getPersistenceContext();
    // A stored paper that is not a purchase document (a loan agreement…) is never read.
    if ((await persistence.documentRepository.findById(documentId))?.documentType) {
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
    await processOcrJob(job.id, {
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
