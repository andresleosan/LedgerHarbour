import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { correctInvoice } from "../../../../../modules/invoices/correct-invoice";
import { correctInvoiceDependencies, invoiceErrorResponse, readInvoiceJson } from "../../../../../modules/invoices/invoice-route-support";
import type { InvoiceId } from "../../../../../modules/invoices/ocr-provider";

type RouteContext = { params: Promise<{ invoiceId: string }> };
const body = z.object({ seen: z.string().min(1).max(40), releaseBank: z.literal(true).optional() }).strict();

/** «Corregir», or «Revisar de nuevo» for one voided or discarded: back to review, to be approved again. */
export async function POST(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const parsed = body.safeParse(await readInvoiceJson(request));
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_INVOICE_CORRECTION", message: "The request to correct is invalid." } }, { status: 400 });
  try {
    return NextResponse.json(await correctInvoice((await context.params).invoiceId as InvoiceId, identity, correctInvoiceDependencies(), parsed.data));
  } catch (error) { return invoiceErrorResponse(error); }
}
