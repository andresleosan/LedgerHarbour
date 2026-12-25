import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse, readJson } from "../../../../../../../../modules/payroll/route-support";
import { postPayRun } from "../../../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; runId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const { businessId, runId } = await context.params;
    return NextResponse.json(await postPayRun(businessId as BusinessId, runId, actor, payrollDependencies(), await readJson(request) ?? {}));
  } catch (error) { return payrollErrorResponse(error); }
}
