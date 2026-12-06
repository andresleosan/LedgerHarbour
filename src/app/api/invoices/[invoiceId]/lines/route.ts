import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { getPurchaseDetail, saveInvoiceLines } from "../../../../../modules/purchases/purchases-service";
import { purchasesDependencies, purchasesErrorResponse, UNAUTHENTICATED } from "../../../../../modules/purchases/route-support";

type RouteContext = { params: Promise<{ invoiceId: string }> };

const TREATMENTS = ["standard", "zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"] as const;
const body = z.object({
  lines: z.array(z.object({
    description: z.string().max(500).optional(),
    quantity: z.number().positive().max(1_000_000).optional(),
    net: z.string().max(20),
    gst: z.string().max(20).optional(),
    gstTreatment: z.enum(TREATMENTS).optional(),
  }).strict()).max(100),
}).strict();

/** Lines and the reasons an invoice cannot be approved yet. */
export async function GET(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return UNAUTHENTICATED();
  try {
    return NextResponse.json(await getPurchaseDetail((await context.params).invoiceId, identity, purchasesDependencies()), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return purchasesErrorResponse(error);
  }
}

/** Replaces the lines; an empty list approves on the document total alone. */
export async function PUT(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return UNAUTHENTICATED();
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_LINES", message: "The invoice lines are not valid." } }, { status: 400 });
  try {
    const lines = parsed.data.lines.map((line) => ({ ...line, confidence: 1 }));
    return NextResponse.json({ lines: await saveInvoiceLines((await context.params).invoiceId, lines, identity, purchasesDependencies()) });
  } catch (error) {
    return purchasesErrorResponse(error);
  }
}
