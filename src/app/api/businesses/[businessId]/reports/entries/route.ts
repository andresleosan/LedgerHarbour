import { NextResponse } from "next/server";

import { identityRequired } from "../../../../../../modules/accounting/money-route-support";
import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { readEntries } from "../../../../../../modules/reports/report-service";
import { reportErrorResponse, reportRouteDependencies } from "../../../../../../modules/reports/route-support";
import { ReportError } from "../../../../../../modules/reports/types";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** The entries behind a report figure; `drill` is the figure's `drill` as JSON. */
export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const { businessId } = await context.params;
    let drill: unknown;
    try { drill = JSON.parse(new URL(request.url).searchParams.get("drill") ?? ""); } catch { throw new ReportError("INVALID_REQUEST", "The figure is not valid."); }
    const response = NextResponse.json(await readEntries(businessId as BusinessId, actor, drill, reportRouteDependencies()));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) { return reportErrorResponse(error); }
}
