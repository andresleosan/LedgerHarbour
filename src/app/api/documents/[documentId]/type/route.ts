import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { startStatementReading } from "../../../../../modules/bank/statement-pdf";
import { asDocumentError, DOCUMENT_ERROR_CODES, OTHER_DOCUMENT_TYPES, type Document } from "../../../../../modules/documents/document-service";
import { validateUpload } from "../../../../../modules/documents/file-validation";
import { refileDocument } from "../../../../../modules/invoices/refile-document";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { authenticatedRateLimitResponse } from "../../../../../modules/security/authenticated-rate-limit";
import type { AuthIdentity } from "../../../../../modules/auth/auth-provider";
import { statementPdfDependencies } from "../../../businesses/[businessId]/statement-readings/support";

type RouteContext = { params: Promise<{ documentId: string }> };
const body = z.object({ type: z.enum(OTHER_DOCUMENT_TYPES), year: z.number().int().min(1900).max(2200).optional() }).strict();

/** Starts reading the stored PDF as a statement; null when no reader is on or it cannot take it (the owner imports it by hand). */
async function readStatement(document: Document, identity: AuthIdentity): Promise<string | null> {
  if (document.originalMimeType !== "application/pdf") return null;
  try {
    const data = new Uint8Array(await new Response(await getPersistenceContext().storage.get(document.privateObjectKey)).arrayBuffer());
    const upload = validateUpload({ name: document.originalFileName, mimeType: document.originalMimeType, sizeBytes: data.byteLength, data });
    return (await startStatementReading(document.businessId, upload, identity, statementPdfDependencies())).id;
  } catch {
    return null;
  }
}

/** A paper read as a purchase that is another kind of paper: it is filed as that, and a statement goes to the bank's reader. */
export async function POST(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const limited = await authenticatedRateLimitResponse("upload", request, identity);
  if (limited) return limited;
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_DOCUMENT_TYPE", message: "The document type is not valid." } }, { status: 400 });
  try {
    const persistence = getPersistenceContext();
    const document = await refileDocument((await context.params).documentId, { type: parsed.data.type, year: parsed.data.year ?? new Date().getUTCFullYear() }, identity, {
      tenancyRepository: persistence.tenancyRepository, documentRepository: persistence.documentRepository, invoices: persistence.invoiceRepository, jobs: persistence.jobRepository,
      storage: persistence.storage, workerQueue: persistence.workerQueue, transaction: persistence.transaction,
    });
    return NextResponse.json({ type: document.documentType, statementReadingId: document.documentType === "bank_statement" ? await readStatement(document, identity) : null });
  } catch (error) {
    const known = asDocumentError(error);
    if (!known) return NextResponse.json({ error: { code: "DOCUMENT_TYPE_FAILED", message: "The document could not be changed." } }, { status: 500 });
    const status = known.code === DOCUMENT_ERROR_CODES.DOCUMENT_NOT_FOUND || known.code === DOCUMENT_ERROR_CODES.BUSINESS_NOT_FOUND ? 404 : known.code === DOCUMENT_ERROR_CODES.IN_USE ? 409 : known.code === DOCUMENT_ERROR_CODES.STORAGE_FAILURE ? 500 : 403;
    return NextResponse.json({ error: { code: known.code, message: known.message } }, { status });
  }
}
