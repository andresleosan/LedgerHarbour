import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../modules/auth/session";
import { asDocumentError, DOCUMENT_ERROR_CODES } from "../../../../modules/documents/document-service";
import { DocumentHeldError, removeDocument, type RemoveDocumentDependencies } from "../../../../modules/documents/remove-document";
import { getPersistenceContext } from "../../../../modules/persistence/repository-factory";

type RouteContext = { params: Promise<{ documentId: string }> };

function dependencies(): RemoveDocumentDependencies {
  const persistence = getPersistenceContext();
  return {
    tenancyRepository: persistence.tenancyRepository, documentRepository: persistence.documentRepository, invoices: persistence.invoiceRepository, jobs: persistence.jobRepository,
    money: persistence.moneyRepository, bank: persistence.bankRepository, readings: persistence.statementReadingRepository, ledger: persistence.ledgerStore, filings: persistence.filingRepository,
    obligations: persistence.profileRepository, yearEnd: persistence.yearEndRepository, workerQueue: persistence.workerQueue, transaction: persistence.transaction,
  };
}

/** «Borrar este papel»: one uploaded by mistake leaves the lists and cannot be opened again. One that the books rest on stays, and the answer says what does. */
export async function DELETE(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  try {
    await removeDocument((await context.params).documentId, identity, dependencies());
    return NextResponse.json({ removed: true });
  } catch (error) {
    if (error instanceof DocumentHeldError) return NextResponse.json({ error: { code: error.code, message: error.message, use: error.use, invoiceId: error.invoiceId } }, { status: 409 });
    const known = asDocumentError(error);
    if (!known || known.code === DOCUMENT_ERROR_CODES.STORAGE_FAILURE) return NextResponse.json({ error: { code: "DOCUMENT_REMOVAL_FAILED", message: "The document could not be deleted." } }, { status: 500 });
    const status = known.code === DOCUMENT_ERROR_CODES.DOCUMENT_NOT_FOUND || known.code === DOCUMENT_ERROR_CODES.BUSINESS_NOT_FOUND ? 404 : 403;
    return NextResponse.json({ error: { code: known.code, message: known.message } }, { status });
  }
}
