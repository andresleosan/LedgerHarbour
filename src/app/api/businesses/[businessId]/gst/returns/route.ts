import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { gstErrorResponse, identityRequired } from "../../../../../../modules/gst/gst-route-support";
import { getGstReturnView } from "../../../../../../modules/gst/gst-service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** The eight boxes, the checks and the corrections of one GST period (`?from=&to=`; default: the current period). */
export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const query = new URL(request.url).searchParams;
  try {
    return NextResponse.json(await getGstReturnView((await context.params).businessId as BusinessId, actor, { from: query.get("from") ?? undefined, to: query.get("to") ?? undefined }));
  } catch (error) { return gstErrorResponse(error); }
}
