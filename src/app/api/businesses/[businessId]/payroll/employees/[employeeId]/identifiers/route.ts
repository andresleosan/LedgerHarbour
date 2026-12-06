import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse } from "../../../../../../../../modules/payroll/route-support";
import { revealEmployeeIdentifiers } from "../../../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; employeeId: string }> };

/** POST, not GET: a reveal is an audited action and must never be cached or prefetched. */
export async function POST(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const { businessId, employeeId } = await context.params;
    return NextResponse.json(await revealEmployeeIdentifiers(businessId as BusinessId, employeeId, actor, payrollDependencies()), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return payrollErrorResponse(error); }
}
