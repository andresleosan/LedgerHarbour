import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { InvoiceReadingError, listInvoiceReadings, MAX_READINGS_ASKED } from "../../../../../modules/invoices/invoice-reading";
import { invoiceReadingDependencies } from "../../../../../modules/invoices/reading-route-support";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

const NO_STORE = { "Cache-Control": "private, no-store" };
const refused = (code: string, message: string, status: number) => NextResponse.json({ error: { code, message } }, { status, headers: NO_STORE });

/** LH-082: where the readings of several papers stand (`ids=a,b,c`), so a screen with a batch asks once and not once per paper. */
export async function GET(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return refused("IDENTITY_REQUIRED", "Sign in is required.", 401);
  const ids = (new URL(request.url).searchParams.get("ids") ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  const valid = ids.length > 0 && ids.length <= MAX_READINGS_ASKED && ids.every((id) => id.length <= 100);
  try {
    const answer = await listInvoiceReadings((await context.params).businessId as BusinessId, valid ? ids : [], identity, invoiceReadingDependencies());
    // Said only to who may ask: a stranger is refused whatever they send.
    if (!valid) return refused("INVALID_REQUEST", "Name between 1 and 100 documents.", 400);
    return NextResponse.json(answer, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof InvoiceReadingError || (error as { name?: unknown } | null)?.name === "InvoiceReadingError") return refused("BUSINESS_ACCESS_DENIED", "Business access denied.", 403);
    return refused("READING_STATUS_FAILED", "The readings could not be checked.", 500);
  }
}
