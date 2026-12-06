import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { listContactInvoices, updateContact } from "../../../../../../modules/purchases/purchases-service";
import { purchasesDependencies, purchasesErrorResponse, UNAUTHENTICATED } from "../../../../../../modules/purchases/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; contactId: string }> };

const TREATMENTS = ["standard", "zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"] as const;
const patch = z.object({
  name: z.string().min(1).max(200).optional(),
  kind: z.enum(["supplier", "customer", "both"]).optional(),
  email: z.string().max(200).nullable().optional(),
  gstNumber: z.string().max(40).nullable().optional(),
  defaultHeadingId: z.string().max(200).nullable().optional(),
  defaultGstTreatment: z.enum(TREATMENTS).nullable().optional(),
  defaultMoneyAccountId: z.string().max(200).nullable().optional(),
}).strict();

export async function GET(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return UNAUTHENTICATED();
  try {
    const { businessId, contactId } = await context.params;
    const invoices = await listContactInvoices(businessId as BusinessId, contactId, identity, purchasesDependencies());
    return NextResponse.json({ invoices: invoices.map((invoice) => ({ id: invoice.id, supplier: invoice.supplier, invoiceNumber: invoice.invoiceNumber, invoiceDate: invoice.invoiceDate, total: invoice.total, reviewState: invoice.reviewState })) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return purchasesErrorResponse(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return UNAUTHENTICATED();
  const parsed = patch.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_CONTACT", message: "The contact details are not valid." } }, { status: 400 });
  try {
    const { businessId, contactId } = await context.params;
    return NextResponse.json(await updateContact(businessId as BusinessId, contactId, parsed.data, identity, purchasesDependencies()));
  } catch (error) {
    return purchasesErrorResponse(error);
  }
}
