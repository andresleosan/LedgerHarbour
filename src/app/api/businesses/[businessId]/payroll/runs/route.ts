import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse, readJson } from "../../../../../../modules/payroll/route-support";
import type { PayRun } from "../../../../../../modules/payroll/repository";
import { createPayRun, listPayRuns } from "../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const url = new URL(request.url);
  const period = url.searchParams.get("period") ?? undefined;
  const status = url.searchParams.get("status") as PayRun["status"] | null;
  try {
    return NextResponse.json({ runs: await listPayRuns((await context.params).businessId as BusinessId, { period, status: status ?? undefined }, actor, payrollDependencies()) });
  } catch (error) { return payrollErrorResponse(error); }
}

export async function POST(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json(await createPayRun((await context.params).businessId as BusinessId, await readJson(request), actor, payrollDependencies()), { status: 201 });
  } catch (error) { return payrollErrorResponse(error); }
}
