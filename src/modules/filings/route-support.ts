import { NextResponse } from "next/server";

import { PayrollError } from "../payroll/repository";
import { ProfileError } from "../profile/errors";
import { RuleMissingError } from "../rules";
import { YearEndError } from "../yearend/types";
import { FILING_ERROR_CODES, FilingError } from "./types";

export const identityRequired = () => NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });

export function filingErrorResponse(error: unknown): NextResponse {
  if (error instanceof FilingError) {
    const status = error.code === FILING_ERROR_CODES.BUSINESS_ACCESS_DENIED || error.code === FILING_ERROR_CODES.NOT_FOUND ? 404
      : error.code === FILING_ERROR_CODES.INSUFFICIENT_CAPABILITY || error.code === FILING_ERROR_CODES.INACTIVE_BUSINESS ? 403
      : error.code === FILING_ERROR_CODES.INVALID_STATE || error.code === FILING_ERROR_CODES.NOT_READY || error.code === FILING_ERROR_CODES.IDENTIFIERS_MASKED || error.code === FILING_ERROR_CODES.NO_OBLIGATION ? 409
      : error.code === FILING_ERROR_CODES.HASH_MISMATCH ? 500
      : error.code === FILING_ERROR_CODES.KIND_NOT_BUILT ? 501 : 400;
    // The detail names blockers and counts, never an identifier.
    return NextResponse.json({ error: { code: error.code, message: "The filing request could not be completed.", ...(error.detail ? { detail: error.detail } : {}) } }, { status });
  }
  if (error instanceof PayrollError) return NextResponse.json({ error: { code: error.code, message: "The payroll figures this pack needs are not ready." } }, { status: 409 });
  if (error instanceof ProfileError) return NextResponse.json({ error: { code: error.code, message: "The request could not be completed." } }, { status: error.code === "BUSINESS_ACCESS_DENIED" ? 404 : error.code === "INSUFFICIENT_CAPABILITY" ? 403 : 400 });
  if (error instanceof RuleMissingError) return NextResponse.json({ error: { code: "RULE_MISSING", message: "The rates for those dates are not in the app." } }, { status: 422 });
  if (error instanceof YearEndError) return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "The request could not be completed." } }, { status: 400 });
  return NextResponse.json({ error: { code: "FILING_REQUEST_FAILED", message: "The filing request could not be completed." } }, { status: 500 });
}

export async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await request.json();
    return body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
