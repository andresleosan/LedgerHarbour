import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse } from "../../../../../../modules/payroll/route-support";
import { prepareEmployerReturn } from "../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const month = new URL(request.url).searchParams.get("month") ?? "";
    return NextResponse.json({ rows: await prepareEmployerReturn((await context.params).businessId as BusinessId, month, actor, payrollDependencies()) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return payrollErrorResponse(error); }
}
