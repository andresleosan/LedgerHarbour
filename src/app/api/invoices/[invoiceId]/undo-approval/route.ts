import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { invoiceErrorResponse, readInvoiceJson, undoApprovalDependencies } from "../../../../../modules/invoices/invoice-route-support";
import type { InvoiceId } from "../../../../../modules/invoices/ocr-provider";
import { undoInvoiceApproval } from "../../../../../modules/invoices/undo-approval";

type RouteContext = { params: Promise<{ invoiceId: string }> };
/** `updatedAt` of the invoice as the approval answered it. */
const body = z.object({ approvedAt: z.string().min(1).max(40) }).strict();

/** «Deshacer»: an approval made a moment ago goes back to review. Asked twice, the second changes nothing. */
export async function POST(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const parsed = body.safeParse(await readInvoiceJson(request));
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_UNDO_APPROVAL", message: "The request to undo is invalid." } }, { status: 400 });
  try {
    return NextResponse.json(await undoInvoiceApproval((await context.params).invoiceId as InvoiceId, parsed.data.approvedAt, identity, undoApprovalDependencies()));
  } catch (error) { return invoiceErrorResponse(error); }
}
