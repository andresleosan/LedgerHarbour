import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { gstErrorResponse, identityRequired } from "../../../../../../modules/gst/gst-route-support";
import { getSchemeCheck } from "../../../../../../modules/gst/gst-service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** Whether a scheme may be switched on from a date (`?scheme=annual&date=2027-01-01`). */
export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const query = new URL(request.url).searchParams;
  try {
    return NextResponse.json(await getSchemeCheck((await context.params).businessId as BusinessId, actor, { scheme: query.get("scheme") ?? undefined, date: query.get("date") ?? undefined }));
  } catch (error) { return gstErrorResponse(error); }
}
