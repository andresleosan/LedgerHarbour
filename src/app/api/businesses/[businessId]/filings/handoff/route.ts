import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { exportHandoff } from "../../../../../../modules/filings/handoff";
import { filingErrorResponse, identityRequired } from "../../../../../../modules/filings/route-support";
import { authenticatedRateLimitResponse } from "../../../../../../modules/security/authenticated-rate-limit";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** FIL-14: the accountant handoff archive of one financial year (`?yearId=`). */
export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const limited = await authenticatedRateLimitResponse("whole-archive", request, actor);
  if (limited) return limited;
  const yearId = new URL(request.url).searchParams.get("yearId") ?? "";
  try {
    const bytes = await exportHandoff((await context.params).businessId as BusinessId, yearId, actor);
    return new NextResponse(Buffer.from(bytes), { headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="accountant-handoff.zip"', "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
