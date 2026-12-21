import { NextResponse } from "next/server";

import { identityRequired } from "../../../../../modules/accounting/money-route-support";
import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { authorizeBank } from "../../../../../modules/bank/context";
import { bankDependencies, bankErrorResponse } from "../../../../../modules/bank/route-support";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { workerConfigured } from "../../../../../modules/config/production-gate";

type RouteContext = { params: Promise<{ businessId: string }> };

/**
 * LH-082: whether the local reader is set up and switched on, for the screens that wait on it. Any member of the business may
 * ask; the answer says nothing about any business's jobs.
 */
export async function GET(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return identityRequired();
  const { businessId } = await context.params;
  try {
    await authorizeBank(businessId, identity, bankDependencies(), "read_finance");
    const enabled = workerConfigured();
    const online = enabled && (await getPersistenceContext().workerQueue.online());
    return NextResponse.json({ enabled, online }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return bankErrorResponse(error);
  }
}
