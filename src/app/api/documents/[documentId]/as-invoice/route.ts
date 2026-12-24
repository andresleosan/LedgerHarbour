import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { asDocumentError, DOCUMENT_ERROR_CODES, toSafeDocument } from "../../../../../modules/documents/document-service";
import { invoiceReadingDependencies } from "../../../../../modules/invoices/reading-route-support";
import { refileAsInvoice } from "../../../../../modules/invoices/refile-document";
import { startUploadedReading } from "../../../../../modules/invoices/uploaded-invoice";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { authenticatedRateLimitResponse } from "../../../../../modules/security/authenticated-rate-limit";
import { statementPdfDependencies } from "../../../businesses/[businessId]/statement-readings/support";

type RouteContext = { params: Promise<{ documentId: string }> };

/** LH-082: a paper taken for a bank statement is an invoice: it is read as one, without uploading it again. */
export async function POST(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const limited = await authenticatedRateLimitResponse("ocr-process", request, identity);
  if (limited) return limited;
  try {
    const dependencies = invoiceReadingDependencies();
    const statements = { ...statementPdfDependencies(), readings: getPersistenceContext().statementReadingRepository };
    const { documentId } = await context.params;
    const document = await refileAsInvoice(documentId, identity, { ...dependencies, statements });
    const reading = await startUploadedReading(document, identity, dependencies);
    return NextResponse.json({ ...toSafeDocument((await dependencies.documentRepository.findById(documentId)) ?? document), reading }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const known = asDocumentError(error);
    if (!known) return NextResponse.json({ error: { code: "DOCUMENT_TYPE_FAILED", message: "The document could not be changed." } }, { status: 500 });
    const status = known.code === DOCUMENT_ERROR_CODES.DOCUMENT_NOT_FOUND || known.code === DOCUMENT_ERROR_CODES.BUSINESS_NOT_FOUND ? 404 : known.code === DOCUMENT_ERROR_CODES.IN_USE ? 409 : known.code === DOCUMENT_ERROR_CODES.STORAGE_FAILURE ? 500 : 403;
    return NextResponse.json({ error: { code: known.code, message: known.message } }, { status });
  }
}
