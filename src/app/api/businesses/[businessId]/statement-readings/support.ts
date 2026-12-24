import { correctInvoiceDependencies } from "../../../../../modules/invoices/invoice-route-support";
import { invoiceReadingDependencies } from "../../../../../modules/invoices/reading-route-support";
import { NextResponse } from "next/server";

import { StatementImportError } from "../../../../../modules/accounting/statement-import-service";
import { createStatementAi } from "../../../../../modules/ai/statement-ai";
import { statementReaderMode } from "../../../../../modules/ai/statement-ai-contract";
import { WorkerStatementAi } from "../../../../../modules/ai/worker-statement-ai";
import { bankDependencies, bankErrorResponse } from "../../../../../modules/bank/route-support";
import type { StatementPdfDependencies } from "../../../../../modules/bank/statement-pdf";
import { DocumentError, DOCUMENT_ERROR_CODES } from "../../../../../modules/documents/document-service";
import { UploadValidationError, UPLOAD_ERROR_CODES } from "../../../../../modules/documents/file-validation";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { statementErrorResponse } from "../statement-imports/support";

/**
 * LH-080: the runtime stores and the configured statement reader (STATEMENT_READER; unset means off). LH-082: with
 * "worker", statements go through the local reader's queue.
 */
export function statementPdfDependencies(): StatementPdfDependencies {
  const persistence = getPersistenceContext();
  const ai = createStatementAi(process.env, persistence.workerQueue);
  return {
    ...bankDependencies(),
    readings: persistence.statementReadingRepository,
    accountDetails: persistence.accountDetailsRepository,
    documentRepository: persistence.documentRepository,
    storage: persistence.storage,
    ai,
    workerQueue: statementReaderMode() === "worker" ? persistence.workerQueue : null,
    // LH-082: with the business's auto-accept on, the lines a confirmation leaves in «Por revisar» go to the reader by themselves.
    readerSettings: persistence.profileRepository,
    classifier: ai instanceof WorkerStatementAi ? ai : null,
  };
}

/** What changing the kind of a stored paper uses: the invoices' readings and the statements'. */
export function refileDependencies() {
  const { statementReadingRepository, transaction } = getPersistenceContext();
  return { ...invoiceReadingDependencies(), transaction, corrections: correctInvoiceDependencies(), statements: { ...statementPdfDependencies(), readings: statementReadingRepository } };
}

/** Upload refusals as the document upload answers them; import refusals as the CSV import does; the rest as the bank routes. */
export function statementPdfErrorResponse(error: unknown): NextResponse {
  if (error instanceof UploadValidationError) {
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status: error.code === UPLOAD_ERROR_CODES.FILE_TOO_LARGE ? 413 : 400 });
  }
  if (error instanceof DocumentError) {
    const status = error.code === DOCUMENT_ERROR_CODES.INACTIVE_BUSINESS || error.code === DOCUMENT_ERROR_CODES.BUSINESS_ACCESS_DENIED ? 403
      : error.code === DOCUMENT_ERROR_CODES.BUSINESS_NOT_FOUND ? 404 : 500;
    return NextResponse.json({ error: { code: error.code, message: error.message } }, { status });
  }
  if (error instanceof StatementImportError) return statementErrorResponse(error);
  return bankErrorResponse(error);
}
