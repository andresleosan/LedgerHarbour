import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired } from "../../../../../../modules/accounting/money-route-support";
import { listStatementPeriods } from "../../../../../../modules/bank/statement-periods";
import { bankDependencies, bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const accountId = new URL(request.url).searchParams.get("accountId") ?? undefined;
  try {
    return NextResponse.json(await listStatementPeriods((await context.params).businessId as BusinessId, accountId, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
