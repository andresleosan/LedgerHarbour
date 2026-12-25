import { NextResponse } from "next/server";

import { wagePayments } from "../bank/wage-payments";
import { LedgerError } from "../ledger/contract";
import { getPersistenceContext } from "../persistence/repository-factory";
import { RuleMissingError } from "../rules";
import { AlreadySavedError } from "../shared/client-key";
import { PAYROLL_ERROR_CODES, PayrollError, type PayrollErrorCode } from "./repository";
import type { PayrollDependencies } from "./service";

const NOT_FOUND = new Set<PayrollErrorCode>([PAYROLL_ERROR_CODES.BUSINESS_ACCESS_DENIED, PAYROLL_ERROR_CODES.EMPLOYEE_NOT_FOUND, PAYROLL_ERROR_CODES.PAY_RUN_NOT_FOUND]);
const BAD_REQUEST = new Set<PayrollErrorCode>([PAYROLL_ERROR_CODES.INVALID_PAYROLL_REQUEST, PAYROLL_ERROR_CODES.IMPORT_INVALID]);

/** One mapping for every payroll route. Messages are fixed text: no identifier ever reaches a response, and no name but that of an employee just saved. */
export function payrollErrorResponse(error: unknown): NextResponse {
  if (error instanceof PayrollError) {
    const status = NOT_FOUND.has(error.code) ? 404 : error.code === PAYROLL_ERROR_CODES.INSUFFICIENT_CAPABILITY ? 403 : BAD_REQUEST.has(error.code) ? 400 : 409;
    const body: { code: PayrollErrorCode; message: string; employeeIds?: string[]; row?: number } = { code: error.code, message: "The payroll request could not be completed." };
    if (error.detail?.employeeIds) body.employeeIds = error.detail.employeeIds;
    if (error.detail?.row !== undefined) body.row = error.detail.row;
    return NextResponse.json({ error: body, ...(error.detail?.lines ? { lines: error.detail.lines } : {}) }, { status });
  }
  if (error instanceof AlreadySavedError) return NextResponse.json({ error: { code: "ALREADY_SAVED", message: "An earlier try was saved.", saved: error.saved } }, { status: 409 });
  if (error instanceof RuleMissingError) return NextResponse.json({ error: { code: "RULE_MISSING", message: "The rates for that date are not available." } }, { status: 422 });
  if (error instanceof LedgerError) return NextResponse.json({ error: { code: error.code, message: "That period is locked." } }, { status: 409 });
  return NextResponse.json({ error: { code: "PAYROLL_REQUEST_FAILED", message: "The payroll request could not be completed." } }, { status: 500 });
}

export function identityRequired(): NextResponse {
  return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function payrollDependencies(): PayrollDependencies {
  const persistence = getPersistenceContext();
  return { tenancyRepository: persistence.tenancyRepository, payroll: persistence.payrollRepository, ledger: persistence.ledgerStore, wages: wagePayments(persistence), allocations: persistence.allocationReader };
}
