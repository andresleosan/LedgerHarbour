import { NextResponse } from "next/server";

import { identityRequired, readJson } from "../accounting/money-route-support";
import { getCurrentIdentity } from "../auth/session";
import type { AuthIdentity } from "../auth/auth-provider";
import { AlreadySavedError } from "../shared/client-key";
import { LedgerError } from "./contract";
import { LedgerServiceError, type LedgerServiceErrorCode } from "./ledger-access";

const SERVICE_STATUS: Record<LedgerServiceErrorCode, number> = {
  ACCESS_DENIED: 404,
  INSUFFICIENT_CAPABILITY: 403,
  INACTIVE_BUSINESS: 403,
  INVALID_REQUEST: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
};
const POSTING_STATUS: Record<LedgerError["code"], number> = { PERIOD_LOCKED: 409, UNBALANCED: 400, EMPTY_ENTRY: 400, UNKNOWN_ACCOUNT: 400 };

/** The one error shape of the ledger routes. Anything unexpected is a 500 with no detail. */
export function ledgerErrorResponse(error: unknown): NextResponse {
  if (error instanceof LedgerServiceError) return NextResponse.json({ error: { code: error.code, message: "The request could not be completed." } }, { status: SERVICE_STATUS[error.code] });
  if (error instanceof AlreadySavedError) return NextResponse.json({ error: { code: "ALREADY_SAVED", message: "An earlier try was saved.", saved: error.saved } }, { status: 409 });
  if (error instanceof LedgerError) return NextResponse.json({ error: { code: error.code, message: error.code === "PERIOD_LOCKED" ? "That period is locked." : "The entry is not valid." } }, { status: POSTING_STATUS[error.code] });
  return NextResponse.json({ error: { code: "LEDGER_REQUEST_FAILED", message: "The ledger request could not be completed." } }, { status: 500 });
}

type RouteContext<P> = { params: Promise<P> };

/** Signs the caller in, reads the body when asked, and turns every failure into the shared response. */
export async function ledgerRoute<P extends { businessId: string }>(
  context: RouteContext<P>,
  request: Request | null,
  run: (input: { actor: AuthIdentity; params: P; body: unknown }) => Promise<unknown>,
  options: { status?: number; body?: boolean } = {},
): Promise<NextResponse> {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    let body: unknown;
    if (options.body && request) {
      const json = await readJson(request);
      if (!json.ok) throw new LedgerServiceError("INVALID_REQUEST");
      body = json.body;
    }
    const result = await run({ actor, params: await context.params, body });
    return NextResponse.json(result ?? { ok: true }, { status: options.status ?? 200 });
  } catch (error) {
    return ledgerErrorResponse(error);
  }
}
