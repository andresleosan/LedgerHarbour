import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse, readJson } from "../../../../../../modules/payroll/route-support";
import { importPayrollSummary } from "../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const body = (await readJson(request)) as { period: string; runDate: string; csv: string };
    return NextResponse.json(await importPayrollSummary((await context.params).businessId as BusinessId, body, actor, payrollDependencies()), { status: 201 });
  } catch (error) { return payrollErrorResponse(error); }
}
