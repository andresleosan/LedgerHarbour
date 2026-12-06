import { NextResponse } from "next/server";

import { HeadingError } from "../accounting/heading-service";
import { LedgerError } from "../ledger/contract";
import { RuleMissingError } from "../rules";
import { YearEndError, type YearEndErrorCode } from "./types";

const STATUS: Record<YearEndErrorCode, number> = {
  YEAR_NOT_FOUND: 404,
  NOT_FOUND: 404,
  INVALID_INPUT: 400,
  REASON_REQUIRED: 400,
  YEAR_LOCKED: 409,
  YEAR_NOT_APPROVED: 409,
  CHECKS_OPEN: 409,
};

const noStore = (response: NextResponse) => {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
};

export function yearEndJson(body: unknown, status = 200): NextResponse {
  return noStore(NextResponse.json(body, { status }));
}

/** Maps what the year-end services throw to a response that names no other business and leaks nothing internal. */
export function yearEndErrorResponse(error: unknown): NextResponse {
  if (error instanceof YearEndError) {
    return yearEndJson({ error: { code: error.code, message: error.message, ...(error.code === "CHECKS_OPEN" ? { open: error.detail } : {}) } }, STATUS[error.code]);
  }
  if (error instanceof HeadingError) {
    const status = error.code === "INSUFFICIENT_CAPABILITY" || error.code === "INACTIVE_BUSINESS" ? 403 : 404;
    return yearEndJson({ error: { code: error.code, message: error.message } }, status);
  }
  if (error instanceof LedgerError) return yearEndJson({ error: { code: error.code, message: "That period is locked or the entry does not balance." } }, 409);
  if (error instanceof RuleMissingError) return yearEndJson({ error: { code: "RULE_MISSING", message: "The rates for that year are not in the rule register yet." } }, 409);
  return yearEndJson({ error: { code: "YEAR_END_REQUEST_FAILED", message: "The year-end request could not be completed." } }, 500);
}

export function invalidYearEndRequest(): NextResponse {
  return yearEndJson({ error: { code: "INVALID_YEAR_END_REQUEST", message: "The year-end request is invalid." } }, 400);
}

export function yearEndIdentityRequired(): NextResponse {
  return yearEndJson({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, 401);
}
