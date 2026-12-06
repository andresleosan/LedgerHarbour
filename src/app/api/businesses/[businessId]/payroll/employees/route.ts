import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse, readJson } from "../../../../../../modules/payroll/route-support";
import { listEmployees, saveEmployee } from "../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json({ employees: await listEmployees((await context.params).businessId as BusinessId, actor, payrollDependencies()) });
  } catch (error) { return payrollErrorResponse(error); }
}

export async function POST(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json(await saveEmployee((await context.params).businessId as BusinessId, null, await readJson(request), actor, payrollDependencies()), { status: 201 });
  } catch (error) { return payrollErrorResponse(error); }
}
