import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import {
  cancelInvoiceReading,
  getInvoiceReading,
  INVOICE_READING_ERROR_CODES,
  InvoiceReadingError,
} from "../../../../../modules/invoices/invoice-reading";
import { invoiceReadingDependencies } from "../../../../../modules/invoices/reading-route-support";

type RouteContext = { params: Promise<{ documentId: string }> };

function errorResponse(error: unknown): NextResponse {
  // Each bundle has its own copy of the module in development: the name and code tell the error apart.
  const candidate = error as { name?: unknown; code?: unknown } | null;
  if (error instanceof InvoiceReadingError || candidate?.name === "InvoiceReadingError") {
    const code = (candidate?.code as string) ?? "";
    const status = code === INVOICE_READING_ERROR_CODES.DOCUMENT_NOT_FOUND ? 404 : code === INVOICE_READING_ERROR_CODES.BUSINESS_ACCESS_DENIED ? 403 : 409;
    return NextResponse.json({ error: { code, message: "The reading could not be changed." } }, { status });
  }
  return NextResponse.json({ error: { code: "READING_STATUS_FAILED", message: "The reading could not be checked." } }, { status: 500 });
}

const NO_STORE = { "Cache-Control": "private, no-store" };

/** LH-082: where the reading of an uploaded invoice or receipt stands, for the screens that wait on the local reader. */
export async function GET(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const { documentId } = await context.params;
  try {
    return NextResponse.json(await getInvoiceReading(documentId, identity, invoiceReadingDependencies()), { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}

/** LH-082: the owner stops a reading that waits for, or is with, the local reader; a later answer brings nothing back. */
export async function DELETE(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const { documentId } = await context.params;
  try {
    return NextResponse.json(await cancelInvoiceReading(documentId, identity, invoiceReadingDependencies()), { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}
