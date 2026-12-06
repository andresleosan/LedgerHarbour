import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../../../modules/auth/session";
import { identityRequired, payrollDependencies, payrollErrorResponse } from "../../../../../../../../../modules/payroll/route-support";
import { payslipPdf } from "../../../../../../../../../modules/payroll/service";
import type { BusinessId } from "../../../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; runId: string; employeeId: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const { businessId, runId, employeeId } = await context.params;
    const pdf = await payslipPdf(businessId as BusinessId, runId, employeeId, actor, payrollDependencies());
    return new NextResponse(Buffer.from(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": 'attachment; filename="payslip.pdf"', "Cache-Control": "no-store" } });
  } catch (error) { return payrollErrorResponse(error); }
}
