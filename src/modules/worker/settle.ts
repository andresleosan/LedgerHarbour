import type { WorkerJobEnd } from "./queue";

/**
 * What the app does when a worker job ends, before the queue marks it done or failed. Throwing keeps the job claimed,
 * so a result is never lost with the app's side half written. A statement writes its reading and an invoice its
 * invoice (both are read while nobody waits); a line proposal is answered to the request that waits for it.
 */
export const settleWorkerJob: WorkerJobEnd = async (job, outcome) => {
  if (job.kind === "line_proposal") return;
  // Loaded here: the persistence context builds the queue with this function, and these modules need the context.
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  const persistence = getPersistenceContext();
  if (job.kind === "invoice_read") {
    const { settleInvoiceReading } = await import("../invoices/invoice-reading");
    await settleInvoiceReading(job, outcome, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      invoices: persistence.invoiceRepository,
      jobs: persistence.jobRepository,
    });
    return;
  }
  const { settleStatementReading } = await import("../bank/statement-pdf");
  await settleStatementReading(job, outcome, {
    tenancyRepository: persistence.tenancyRepository,
    readings: persistence.statementReadingRepository,
    accountDetails: persistence.accountDetailsRepository,
    documentRepository: persistence.documentRepository,
    storage: persistence.storage,
  });
};
