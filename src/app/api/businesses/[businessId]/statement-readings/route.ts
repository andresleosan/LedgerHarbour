import { NextResponse } from "next/server";

import { identityRequired } from "../../../../../modules/accounting/money-route-support";
import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { startStatementReading } from "../../../../../modules/bank/statement-pdf";
import { MAX_UPLOAD_REQUEST_BODY_BYTES, MAX_UPLOAD_SIZE_BYTES, UploadValidationError, UPLOAD_ERROR_CODES, validateUpload } from "../../../../../modules/documents/file-validation";
import { refuseReadOnlyMember } from "../../../../../modules/permissions/read-only-guard";
import { enforceAuthenticatedRateLimit, rateLimitedResponse } from "../../../../../modules/security/authenticated-rate-limit";
import { AuthenticatedRateLimitError } from "../../../../../modules/security/rate-limit-errors";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { statementPdfDependencies, statementPdfErrorResponse } from "./support";

type RouteContext = { params: Promise<{ businessId: string }> };

function requestError(code: string, status: number): NextResponse {
  return NextResponse.json({ error: { code, message: "The upload request is invalid." } }, { status });
}

/** LH-080: keeps a statement PDF and starts reading it; the screen then asks for the reading until it is ready. */
export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const identity = await getCurrentIdentity();
  if (!identity) return identityRequired();
  try {
    await enforceAuthenticatedRateLimit("upload", identity.providerUserId, request.headers);
  } catch (error) {
    if (error instanceof AuthenticatedRateLimitError) return rateLimitedResponse(error.resetAt);
    return requestError("RATE_LIMIT_UNAVAILABLE", 503);
  }
  const length = request.headers.get("content-length")?.trim() ?? "";
  if (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length))) return requestError("UPLOAD_LENGTH_REQUIRED", 411);
  if (Number(length) > MAX_UPLOAD_REQUEST_BODY_BYTES) return requestError("UPLOAD_REQUEST_TOO_LARGE", 413);
  const { businessId } = await context.params;
  try {
    // A body that is not a form is refused like a form without a file.
    const value = (await request.formData().catch(() => null))?.get("file");
    if (typeof File === "undefined" || !(value instanceof File)) throw new UploadValidationError(UPLOAD_ERROR_CODES.INVALID_METADATA);
    if (value.size > MAX_UPLOAD_SIZE_BYTES) throw new UploadValidationError(UPLOAD_ERROR_CODES.FILE_TOO_LARGE);
    const data = new Uint8Array(await value.arrayBuffer());
    const upload = validateUpload({ name: value.name, mimeType: value.type, sizeBytes: value.size, data });
    return NextResponse.json(await startStatementReading(businessId as BusinessId, upload, identity, statementPdfDependencies()), { status: 202 });
  } catch (error) {
    return statementPdfErrorResponse(error);
  }
}
