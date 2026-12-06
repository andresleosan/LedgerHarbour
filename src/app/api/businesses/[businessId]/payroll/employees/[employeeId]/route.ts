import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse, readJson } from "../../../../../../../modules/payroll/route-support";
import { saveEmployee } from "../../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; employeeId: string }> };

export async function PATCH(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const { businessId, employeeId } = await context.params;
    return NextResponse.json(await saveEmployee(businessId as BusinessId, employeeId, await readJson(request), actor, payrollDependencies()));
  } catch (error) { return payrollErrorResponse(error); }
}
