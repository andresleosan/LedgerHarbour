import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import {
  createDocument,
  DocumentError,
  OTHER_DOCUMENT_TYPES,
  type OtherDocumentType,
  DOCUMENT_ERROR_CODES,
  toSafeDocument,
} from "../../../../../modules/documents/document-service";
import { PurchasesError } from "../../../../../modules/purchases/repository";
import { purchasesErrorResponse } from "../../../../../modules/purchases/route-support";
import { listOtherDocuments } from "../../../../../modules/purchases/purchases-service";
import { listDocuments } from "../../../../../modules/documents/document-list-service";
import { MAX_UPLOAD_REQUEST_BODY_BYTES, MAX_UPLOAD_SIZE_BYTES, UploadValidationError, UPLOAD_ERROR_CODES, validateUpload } from "../../../../../modules/documents/file-validation";
import { isBankStatementPdf } from "../../../../../modules/documents/statement-detect";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { enforceAuthenticatedRateLimit } from "../../../../../modules/security/authenticated-rate-limit";
import { AuthenticatedRateLimitError, AuthenticatedRateLimitUnavailableError } from "../../../../../modules/security/rate-limit-errors";
import { refuseReadOnlyMember } from "../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

function errorResponse(error: unknown): NextResponse {
  if (error instanceof UploadValidationError) {
    const status = error.code === UPLOAD_ERROR_CODES.FILE_TOO_LARGE ? 413 : 400;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  if (error instanceof DocumentError) {
    const status = error.code === DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM ? 409 :
      error.code === DOCUMENT_ERROR_CODES.INACTIVE_BUSINESS || error.code === DOCUMENT_ERROR_CODES.BUSINESS_ACCESS_DENIED ? 403 :
      error.code === DOCUMENT_ERROR_CODES.BUSINESS_NOT_FOUND ? 404 :
      error.code === DOCUMENT_ERROR_CODES.STORAGE_FAILURE ? 500 : 400;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  return NextResponse.json({ error: { code: "INVALID_UPLOAD", message: "The document could not be uploaded." } }, { status: 400 });
}

function requestLengthError(status: 411 | 413): NextResponse {
  return NextResponse.json({
    error: {
      code: status === 413 ? "UPLOAD_REQUEST_TOO_LARGE" : "UPLOAD_LENGTH_REQUIRED",
      message: "The upload request is invalid.",
    },
  }, { status });
}

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  try {
    await enforceAuthenticatedRateLimit("upload", identity.providerUserId, request.headers);
  } catch (error) {
    if (error instanceof AuthenticatedRateLimitError || (error as { code?: unknown })?.code === "AUTHENTICATED_RATE_LIMITED") {
      return NextResponse.json({ error: { code: "RATE_LIMITED", message: "Too many requests." } }, { status: 429 });
    }
    if (error instanceof AuthenticatedRateLimitUnavailableError || (error as { code?: unknown })?.code === "AUTHENTICATED_RATE_LIMIT_UNAVAILABLE") {
      return NextResponse.json({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "Upload protection is temporarily unavailable." } }, { status: 503 });
    }
    return NextResponse.json({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "Upload protection is temporarily unavailable." } }, { status: 503 });
  }
  const contentLength = request.headers.get("content-length");
  if (!contentLength || !/^\d+$/.test(contentLength.trim())) return requestLengthError(411);
  const requestBodyBytes = Number(contentLength);
  if (!Number.isSafeInteger(requestBodyBytes)) return requestLengthError(411);
  if (requestBodyBytes > MAX_UPLOAD_REQUEST_BODY_BYTES) return requestLengthError(413);
  const { businessId } = await context.params;
  try {
    const form = await request.formData();
    const value = form.get("file");
    if (typeof File === "undefined" || !(value instanceof File)) throw new Error("missing file");
    if (value.size > MAX_UPLOAD_SIZE_BYTES) {
      throw new UploadValidationError(UPLOAD_ERROR_CODES.FILE_TOO_LARGE);
    }
    const data = new Uint8Array(await value.arrayBuffer());
    // A paper that is not a purchase invoice (a loan agreement, a licence…) is stored with a type and a year and never read.
    const typeField = form.get("documentType");
    const yearField = form.get("documentYear");
    let other: { type: OtherDocumentType; year: number } | undefined;
    if (typeof typeField === "string" && typeField !== "") {
      const year = typeof yearField === "string" && /^\d{4}$/.test(yearField) ? Number(yearField) : NaN;
      if (!OTHER_DOCUMENT_TYPES.includes(typeField as OtherDocumentType) || !Number.isInteger(year)) throw new UploadValidationError(UPLOAD_ERROR_CODES.INVALID_METADATA);
      other = { type: typeField as OtherDocumentType, year };
    }
    const upload = validateUpload({ name: value.name, mimeType: value.type, sizeBytes: value.size, data });
    // Asked by the upload screen: a statement is not stored as a purchase; the screen offers the bank's import instead.
    if (!other && form.get("detectStatement") === "1" && await isBankStatementPdf(upload)) return NextResponse.json({ looksLike: "bank_statement" });
    const persistence = getPersistenceContext();
    const document = await createDocument({ businessId: businessId as BusinessId, upload, other }, identity, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      storage: persistence.storage,
      jobs: persistence.jobRepository,
    });
    return NextResponse.json(toSafeDocument(document), { status: 201 });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function GET(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const { businessId } = await context.params;
  try {
    const persistence = getPersistenceContext();
    if (new URL(request.url).searchParams.get("kind") === "other") {
      const yearParam = new URL(request.url).searchParams.get("year");
      const others = await listOtherDocuments(businessId as BusinessId, identity, { year: yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : undefined }, { tenancyRepository: persistence.tenancyRepository, documentRepository: persistence.documentRepository });
      return NextResponse.json({ documents: others.map(toSafeDocument) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const documents = await listDocuments(businessId as BusinessId, identity, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      invoices: persistence.invoiceRepository,
      jobs: persistence.jobRepository,
    });
    return NextResponse.json({ documents }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof DocumentError) return errorResponse(error);
    if (error instanceof PurchasesError) return purchasesErrorResponse(error);
    return NextResponse.json({ error: { code: "DOCUMENT_LIST_FAILED", message: "The documents could not be listed." } }, { status: 500 });
  }
}
