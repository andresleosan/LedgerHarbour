import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import type { AuthIdentity } from "../../../../../modules/auth/auth-provider";
import { authorizeBank, BankError } from "../../../../../modules/bank/context";
import { discardStatementReading, startStatementReading } from "../../../../../modules/bank/statement-pdf";
import {
  asDocumentError,
  BusinessDailyLimitError,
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
import { MAX_UPLOAD_REQUEST_BODY_BYTES, MAX_UPLOAD_SIZE_BYTES, UploadValidationError, UPLOAD_ERROR_CODES, validateUpload, type ValidatedUpload } from "../../../../../modules/documents/file-validation";
import { discardedInvoice, existingPapers } from "../../../../../modules/documents/existing-papers";
import { requireReadable, UnreadableUploadError } from "../../../../../modules/documents/upload-checks";
import type { DocumentId } from "../../../../../modules/invoices/ocr-provider";
import { invoicesUseReader } from "../../../../../modules/invoices/invoice-reading";
import { invoiceReadingDependencies } from "../../../../../modules/invoices/reading-route-support";
import { refileAsInvoice, refileDocument } from "../../../../../modules/invoices/refile-document";
import { startUploadedReading } from "../../../../../modules/invoices/uploaded-invoice";
import { createBusinessUploadRateLimiter } from "../../../../../modules/security/rate-limit";
import { refileDependencies, statementPdfDependencies } from "../statement-readings/support";
import { isBankStatementPdf } from "../../../../../modules/documents/statement-detect";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { enforceAuthenticatedRateLimit, rateLimitedResponse } from "../../../../../modules/security/authenticated-rate-limit";
import { AuthenticatedRateLimitError, AuthenticatedRateLimitUnavailableError } from "../../../../../modules/security/rate-limit-errors";
import { refuseReadOnlyMember } from "../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

function errorResponse(error: unknown): NextResponse {
  if (error instanceof BusinessDailyLimitError) return rateLimitedResponse(error.resetAt, "BUSINESS_DAILY_LIMIT");
  if (error instanceof UnreadableUploadError) {
    return NextResponse.json({ error: { code: error.code, message: "The document cannot be read.", ...error.details } }, { status: 422 });
  }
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

/**
 * LH-082: a bank statement is stored as one and starts being read here. When nobody can read it as a statement it says why, and
 * nothing was stored or changed. An earlier upload of the same file as a purchase that could not be read, or whose invoice was
 * discarded, becomes the statement it is once its reading has started.
 */
async function startStatement(businessId: BusinessId, upload: ValidatedUpload, identity: AuthIdentity): Promise<NextResponse> {
  const { documentRepository, invoiceRepository, statementReadingRepository } = getPersistenceContext();
  const dependencies = statementPdfDependencies();
  // Before looking at anything the business has: what is already there is only told to who may see it.
  await authorizeBank(businessId, identity, dependencies, "edit_finance").catch((error: unknown) => {
    throw error instanceof BankError ? new DocumentError(DOCUMENT_ERROR_CODES.BUSINESS_ACCESS_DENIED) : error;
  });
  const before = await documentRepository.findByChecksum?.(businessId, upload.checksum) ?? null;
  const purchase = before && before.documentType !== "bank_statement" ? before : null;
  if (purchase && (purchase.documentType !== undefined || (purchase.status !== "failed" && !discardedInvoice(await invoiceRepository.findByDocumentId(purchase.id as DocumentId))))) {
    throw new DocumentError(DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM);
  }
  const alreadyThere = await statementReadingRepository.findLiveByHash(businessId, upload.checksum) !== null;
  try {
    const statement = await startStatementReading(businessId, upload, identity, dependencies);
    if (purchase) {
      try {
        await refileDocument(purchase.id, { type: "bank_statement", year: new Date().getUTCFullYear() }, identity, refileDependencies());
      } catch (error) {
        // Somebody took it for something else meanwhile: it stays as they left it.
        if (!alreadyThere) await discardStatementReading(businessId, statement.id, identity, dependencies).catch(() => undefined);
        throw error;
      }
    }
    const document = await documentRepository.findByChecksum?.(businessId, upload.checksum);
    if (!document) throw new DocumentError(DOCUMENT_ERROR_CODES.STORAGE_FAILURE);
    return NextResponse.json({ looksLike: "bank_statement", document: toSafeDocument(document), statement, alreadyThere }, { status: 201 });
  } catch (error) {
    const code = error instanceof BankError ? error.code : null;
    if (code === null) throw error;
    const reason = code === "READER_OFF" || code === "READING_LIMIT" || code === "PDF_PAGES" ? code : "UNAVAILABLE";
    return NextResponse.json({ looksLike: "bank_statement", statement: null, reason });
  }
}

/** The same file kept as a statement that nobody is reading becomes the invoice the owner says it is; null while it has a reading. */
async function statementToInvoice(businessId: BusinessId, checksum: string, identity: AuthIdentity) {
  const { documentRepository, statementReadingRepository } = getPersistenceContext();
  const [kept, live] = await Promise.all([documentRepository.findByChecksum?.(businessId, checksum), statementReadingRepository.findLiveByHash(businessId, checksum)]);
  return kept && !live ? refileAsInvoice(kept.id, identity, refileDependencies()) : null;
}

/** The paper a duplicate upload repeats, to take the owner to it; nothing when it cannot be told. */
async function duplicateOf(businessId: BusinessId, checksum: string) {
  const persistence = getPersistenceContext();
  const [existing] = await existingPapers(businessId, [checksum], { documentRepository: persistence.documentRepository, invoices: persistence.invoiceRepository, readings: persistence.statementReadingRepository }).catch(() => []);
  return existing ? { existing } : {};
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
      return rateLimitedResponse((error as { resetAt?: unknown }).resetAt);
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
  let checksum: string | null = null;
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
    checksum = upload.checksum;
    // Asked by the upload screen, unless the owner has said it is an invoice. "start": stored as a statement and read; "1": only said.
    const asInvoice = form.get("asInvoice") === "1";
    const detect = asInvoice ? null : form.get("detectStatement");
    const persistence = getPersistenceContext();
    // Kept as a statement already, perhaps because a person said so: it is one, whatever its text looks like.
    const keptAsStatement = !other && (await persistence.documentRepository.findByChecksum?.(businessId as BusinessId, upload.checksum))?.documentType === "bank_statement";
    if (!other && ((detect === "start" && keptAsStatement) || ((detect === "1" || detect === "start") && await isBankStatementPdf(upload)))) {
      return detect === "1" ? NextResponse.json({ looksLike: "bank_statement" }) : await startStatement(businessId as BusinessId, upload, identity);
    }
    if (!other) await requireReadable(upload, invoicesUseReader());
    const refiled = asInvoice && keptAsStatement ? await statementToInvoice(businessId as BusinessId, upload.checksum, identity) : null;
    const document = refiled ?? await createDocument({ businessId: businessId as BusinessId, upload, other }, identity, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      storage: persistence.storage,
      jobs: persistence.jobRepository,
      dailyLimiter: createBusinessUploadRateLimiter(),
    });
    if (other) return NextResponse.json(toSafeDocument(document), { status: 201 });
    const reading = await startUploadedReading(document, identity, invoiceReadingDependencies());
    const latest = await persistence.documentRepository.findById(document.id).catch(() => null);
    return NextResponse.json({ ...toSafeDocument(latest ?? document), reading }, { status: 201 });
  } catch (error) {
    const known = asDocumentError(error);
    if (known?.code === DOCUMENT_ERROR_CODES.DUPLICATE_CHECKSUM && checksum) {
      return NextResponse.json({ error: { code: known.code, message: known.message, ...(await duplicateOf(businessId as BusinessId, checksum)) } }, { status: 409 });
    }
    return errorResponse(known ?? error);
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
