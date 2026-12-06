import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../../modules/auth/session";
import { renderSalesInvoicePdf } from "../../../../../../../../modules/sales/invoice-pdf";
import { salesDependencies, salesErrorResponse, type RouteContext } from "../../../../../../../../modules/sales/route-support";
import type { BusinessId } from "../../../../../../../../modules/tenancy/types";

export async function GET(_request: Request, context: RouteContext<"invoiceId">) {
  const actor = await getCurrentIdentity();
  if (!actor) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  try {
    const { businessId, invoiceId } = await context.params;
    const { fileName, bytes } = await renderSalesInvoicePdf(businessId as BusinessId, invoiceId, actor, salesDependencies());
    return new NextResponse(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${fileName}"`, "cache-control": "private, no-store" } });
  } catch (error) {
    return salesErrorResponse(error);
  }
}
