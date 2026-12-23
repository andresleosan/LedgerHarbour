import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { invoiceErrorResponse, invoiceReviewDependencies } from "../../../../../../modules/invoices/invoice-route-support";
import { listPendingInvoices } from "../../../../../../modules/invoices/pending-invoices";
import { AuthorizationError } from "../../../../../../modules/permissions/authorize";
import { BusinessLifecycleError } from "../../../../../../modules/tenancy/business-lifecycle-service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** The purchase invoices waiting for the owner, with what each one still asks. */
export async function GET(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  try {
    const pending = await listPendingInvoices((await context.params).businessId as BusinessId, identity, invoiceReviewDependencies());
    return NextResponse.json(pending, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof AuthorizationError || error instanceof BusinessLifecycleError) return NextResponse.json({ error: { code: "BUSINESS_ACCESS_DENIED", message: "Business access denied." } }, { status: 403 });
    return invoiceErrorResponse(error);
  }
}
