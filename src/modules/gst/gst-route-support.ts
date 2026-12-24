import { NextResponse } from "next/server";

import { RuleMissingError } from "../rules";
import { GST_ERROR_CODES, GstError } from "./gst-service";

export function gstErrorResponse(error: unknown): NextResponse {
  if (error instanceof GstError) {
    const status = error.code === GST_ERROR_CODES.BUSINESS_ACCESS_DENIED || error.code === GST_ERROR_CODES.NOT_FOUND ? 404
      : error.code === GST_ERROR_CODES.INSUFFICIENT_CAPABILITY || error.code === GST_ERROR_CODES.INACTIVE_BUSINESS ? 403
      : error.code === GST_ERROR_CODES.PERIOD_LOCKED ? 409 : 400;
    return NextResponse.json({ error: { code: error.code, message: "The GST request could not be completed." } }, { status });
  }
  if (error instanceof RuleMissingError) return NextResponse.json({ error: { code: "RULE_MISSING", message: "The rates for those dates are not in the app." } }, { status: 422 });
  return NextResponse.json({ error: { code: "GST_REQUEST_FAILED", message: "The GST request could not be completed." } }, { status: 500 });
}

export const identityRequired = () => NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });

export async function readJsonBody(request: Request): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await request.json();
    return body !== null && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
