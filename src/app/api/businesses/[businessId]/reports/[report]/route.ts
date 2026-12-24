import { NextResponse } from "next/server";

import { readOnce } from "../../../../../../db/read-once";
import { identityRequired } from "../../../../../../modules/accounting/money-route-support";
import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { exportReport, readReport } from "../../../../../../modules/reports/report-service";
import { reportErrorResponse, reportRouteDependencies } from "../../../../../../modules/reports/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; report: string }> };

/** One report as JSON, or as a CSV or PDF download with `format=csv` or `format=pdf`. For members with `read_finance`. */
async function read(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const { businessId, report } = await context.params;
    const params = new URL(request.url).searchParams;
    const format = params.get("format") ?? "json";
    if (format === "csv" || format === "pdf") {
      const file = await exportReport(businessId as BusinessId, actor, report, params, format, reportRouteDependencies());
      return new Response(file.body as BodyInit, { headers: { "Content-Type": file.contentType, "Content-Disposition": `attachment; filename="${file.filename}"`, "Cache-Control": "private, no-store" } });
    }
    const response = NextResponse.json(await readReport(businessId as BusinessId, actor, report, params, reportRouteDependencies()));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) { return reportErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
