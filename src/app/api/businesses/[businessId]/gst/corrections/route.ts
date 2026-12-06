import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { gstErrorResponse, identityRequired, readJsonBody } from "../../../../../../modules/gst/gst-route-support";
import { addGstCorrection, GST_ERROR_CODES, GstError, listGstCorrections } from "../../../../../../modules/gst/gst-service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json(await listGstCorrections((await context.params).businessId as BusinessId, actor));
  } catch (error) { return gstErrorResponse(error); }
}

/** Body: `originalFrom`, `originalTo`, `description`, `gstEffectPence`, `box` (6 or 7), `date`, optional `counterAccount`. */
export async function POST(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const body = await readJsonBody(request);
  if (!body) return gstErrorResponse(new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST));
  try {
    return NextResponse.json(await addGstCorrection((await context.params).businessId as BusinessId, actor, body), { status: 201 });
  } catch (error) { return gstErrorResponse(error); }
}
