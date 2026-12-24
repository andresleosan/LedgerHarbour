import { NextResponse } from "next/server";
import type { ZodType } from "zod";

import { MoneyError } from "../accounting/money-repository";
import { moneyErrorResponse, readJson } from "../accounting/money-route-support";
import { getCurrentIdentity } from "../auth/session";
import type { AuthIdentity } from "../auth/auth-provider";
import { LedgerError } from "../ledger/contract";
import { refuseReadOnlyMember } from "../permissions/read-only-guard";
import { getPersistenceContext } from "../persistence/repository-factory";
import { RuleMissingError } from "../rules";
import { AlreadySavedError } from "../shared/client-key";
import type { BusinessId } from "../tenancy/types";
import { salesDependenciesFrom, type SalesDependencies } from "./context";
import { SalesError, type SalesErrorCode } from "./types";

export type RouteContext<Params extends string = never> = { params: Promise<{ businessId: string } & Record<Params, string>> };

const NOT_FOUND = new Set<SalesErrorCode>(["BUSINESS_ACCESS_DENIED", "INVOICE_NOT_FOUND", "TAKING_NOT_FOUND", "SETTLEMENT_NOT_FOUND"]);
const BAD_REQUEST = new Set<SalesErrorCode>(["INVALID_SALES_REQUEST", "SERVICE_CHARGE_ANSWERS_REQUIRED", "CASH_ACCOUNT_REQUIRED", "UNKNOWN_INCOME_ACCOUNT"]);

export function salesErrorResponse(error: unknown): NextResponse {
  if (error instanceof SalesError) {
    const status = NOT_FOUND.has(error.code) ? 404 : error.code === "INSUFFICIENT_CAPABILITY" ? 403 : BAD_REQUEST.has(error.code) ? 400 : 409;
    return NextResponse.json({ error: { code: error.code, message: "The sales request could not be completed." } }, { status });
  }
  if (error instanceof AlreadySavedError) return NextResponse.json({ error: { code: "ALREADY_SAVED", message: "An earlier try was saved.", saved: error.saved } }, { status: 409 });
  if (error instanceof MoneyError || error instanceof LedgerError) return moneyErrorResponse(error);
  if (error instanceof RuleMissingError) return NextResponse.json({ error: { code: "RULE_MISSING", message: "No rule covers that date." } }, { status: 422 });
  return NextResponse.json({ error: { code: "SALES_REQUEST_FAILED", message: "The sales request could not be completed." } }, { status: 500 });
}

export const salesDependencies = (): SalesDependencies => salesDependenciesFrom(getPersistenceContext());

/**
 * Signs the caller in, validates the body against `schema` when one is given, and runs `operation`.
 * Every failure becomes a JSON error; the service authorises the business before it reads anything.
 */
export async function handle<Body>(
  request: Request,
  context: RouteContext,
  options: { schema?: ZodType<Body>; status?: number },
  operation: (input: { businessId: BusinessId; actor: AuthIdentity; body: Body; deps: SalesDependencies; query: URLSearchParams }) => Promise<unknown>,
): Promise<NextResponse> {
  const actor = await getCurrentIdentity();
  if (!actor) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  if (request.method !== "GET") {
    const readOnly = await refuseReadOnlyMember(context);
    if (readOnly) return readOnly;
  }
  let body = undefined as Body;
  if (options.schema) {
    const json = await readJson(request);
    const parsed = json.ok ? options.schema.safeParse(json.body) : null;
    if (!parsed?.success) return NextResponse.json({ error: { code: "INVALID_SALES_REQUEST", message: "The sales request is invalid." } }, { status: 400 });
    body = parsed.data;
  }
  try {
    const result = await operation({ businessId: (await context.params).businessId as BusinessId, actor, body, deps: salesDependencies(), query: new URL(request.url).searchParams });
    return NextResponse.json(result, { status: options.status ?? 200 });
  } catch (error) {
    return salesErrorResponse(error);
  }
}
