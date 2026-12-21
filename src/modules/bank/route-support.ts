import { NextResponse } from "next/server";

import { moneyDependencies, moneyErrorResponse } from "../accounting/money-route-support";
import type { MoneyDependencies } from "../accounting/money-service";
import { getPersistenceContext } from "../persistence/repository-factory";
import { ALLOCATION_ERROR_CODES, AllocationError } from "./allocations";
import { BANK_ERROR_CODES, BankError, type BankDependencies, type BankErrorCode } from "./context";

const NOT_FOUND = new Set<BankErrorCode>([
  BANK_ERROR_CODES.PERIOD_NOT_FOUND, BANK_ERROR_CODES.ACCOUNT_NOT_FOUND, BANK_ERROR_CODES.RULE_NOT_FOUND, BANK_ERROR_CODES.MOVEMENT_NOT_FOUND,
  BANK_ERROR_CODES.LOAN_NOT_FOUND, BANK_ERROR_CODES.DOCUMENT_NOT_FOUND, BANK_ERROR_CODES.BUSINESS_ACCESS_DENIED,
  BANK_ERROR_CODES.READING_NOT_FOUND,
]);
const BAD_REQUEST = new Set<BankErrorCode>([
  BANK_ERROR_CODES.INVALID_RANGE, BANK_ERROR_CODES.INVALID_BALANCE, BANK_ERROR_CODES.INVALID_RULE, BANK_ERROR_CODES.INVALID_KIND,
  BANK_ERROR_CODES.INVALID_LOAN, BANK_ERROR_CODES.INVALID_COUNT, BANK_ERROR_CODES.SPLIT_MISMATCH, BANK_ERROR_CODES.DOCUMENT_NOT_PDF,
  BANK_ERROR_CODES.INVALID_TEXT, BANK_ERROR_CODES.INVALID_CHOICE, BANK_ERROR_CODES.PDF_PAGES, BANK_ERROR_CODES.INVALID_CORRECTION,
]);
// The AI cap answers 429 and an AI that gave no usable answer 503: the owner can still choose by hand.
const OTHER_STATUS: Partial<Record<BankErrorCode, number>> = { [BANK_ERROR_CODES.AI_LIMIT]: 429, [BANK_ERROR_CODES.AI_UNAVAILABLE]: 503, [BANK_ERROR_CODES.AI_TIMEOUT]: 503, [BANK_ERROR_CODES.READING_LIMIT]: 429 };

/** The runtime repositories for the bank routes: the money ones plus the bank rows, documents and profile. */
export function bankDependencies(): BankDependencies & MoneyDependencies {
  const persistence = getPersistenceContext();
  return { ...moneyDependencies(), bank: persistence.bankRepository, documents: persistence.documentRepository, profile: persistence.profileReader };
}

/** Bank refusals: not found 404, bad input 400, no permission 403, anything else a state conflict 409. The rest maps like the money routes. */
export function bankErrorResponse(error: unknown): NextResponse {
  if (error instanceof BankError) {
    const status = NOT_FOUND.has(error.code) ? 404 : BAD_REQUEST.has(error.code) ? 400 : error.code === BANK_ERROR_CODES.INSUFFICIENT_CAPABILITY ? 403 : OTHER_STATUS[error.code] ?? 409;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  if (error instanceof AllocationError) {
    const status = error.code === ALLOCATION_ERROR_CODES.INVALID_ALLOCATION ? 400 : error.code === ALLOCATION_ERROR_CODES.MOVEMENT_NOT_FOUND || error.code === ALLOCATION_ERROR_CODES.ITEM_NOT_FOUND ? 404 : 409;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  return moneyErrorResponse(error);
}
