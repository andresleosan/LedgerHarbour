import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest } from "../../../../../../modules/accounting/money-route-support";
import { listOwnerMoney } from "../../../../../../modules/bank/owner-money";
import { bankDependencies, bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const query = new URL(request.url).searchParams;
  const from = query.get("from");
  const to = query.get("to");
  if (!from || !to) return invalidMoneyRequest();
  try {
    return NextResponse.json(await listOwnerMoney((await context.params).businessId as BusinessId, { from, to }, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
