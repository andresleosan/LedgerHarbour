import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { discardInvoice } from "../../../../../modules/invoices/invoice-payment-service";
import { invoiceRouteDependencies, invoiceErrorResponse, readInvoiceJson } from "../../../../../modules/invoices/invoice-route-support";
import type { InvoiceId } from "../../../../../modules/invoices/ocr-provider";

type RouteContext = { params: Promise<{ invoiceId: string }> };
const body = z.object({}).strict();

/** Throws away a paper read but not approved. Discarding twice changes nothing. */
export async function POST(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  if (!body.safeParse(await readInvoiceJson(request)).success) return NextResponse.json({ error: { code: "INVALID_INVOICE_DISCARD", message: "The invoice discard request is invalid." } }, { status: 400 });
  try {
    return NextResponse.json(await discardInvoice((await context.params).invoiceId as InvoiceId, identity, invoiceRouteDependencies()));
  } catch (error) { return invoiceErrorResponse(error); }
}
