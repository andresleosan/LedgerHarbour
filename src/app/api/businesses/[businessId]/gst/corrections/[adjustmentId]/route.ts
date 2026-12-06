import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { gstErrorResponse, identityRequired, readJsonBody } from "../../../../../../../modules/gst/gst-route-support";
import { GST_ERROR_CODES, GstError, reportGstCorrection } from "../../../../../../../modules/gst/gst-service";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; adjustmentId: string }> };

/** The owner records that a disclosure was sent to Revenue Jersey. Body: `{ reportedOn }`. */
export async function PATCH(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const body = await readJsonBody(request);
  if (!body) return gstErrorResponse(new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST));
  try {
    const { businessId, adjustmentId } = await context.params;
    return NextResponse.json(await reportGstCorrection(businessId as BusinessId, actor, adjustmentId, body.reportedOn));
  } catch (error) { return gstErrorResponse(error); }
}
