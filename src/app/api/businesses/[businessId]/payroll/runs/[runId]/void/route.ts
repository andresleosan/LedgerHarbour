import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse } from "../../../../../../../../modules/payroll/route-support";
import { voidPayRun } from "../../../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; runId: string }> };

export async function POST(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const { businessId, runId } = await context.params;
    return NextResponse.json(await voidPayRun(businessId as BusinessId, runId, actor, payrollDependencies()));
  } catch (error) { return payrollErrorResponse(error); }
}
