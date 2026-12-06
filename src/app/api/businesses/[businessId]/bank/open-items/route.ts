import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired } from "../../../../../../modules/accounting/money-route-support";
import { listOpenItems } from "../../../../../../modules/bank/service";
import { bankDependencies, bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json(await listOpenItems((await context.params).businessId as BusinessId, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
