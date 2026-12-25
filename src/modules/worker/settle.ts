import { isAutoInvoice, isAutoProposal } from "./auto-proposal";
import type { WorkerJobEnd } from "./queue";

/**
 * What the app does when a worker job ends, before the queue marks it done or failed. Throwing keeps the job claimed,
 * so a result is never lost with the app's side half written. A statement writes its reading and an invoice its
 * invoice (both are read while nobody waits); a line proposal is answered to the request that waits for it.
 */
export const settleWorkerJob: WorkerJobEnd = async (job, outcome) => {
  // A person's proposal is answered to the request that waits for it; an automatic one (LH-082) is settled here.
  if (job.kind === "line_proposal" && !isAutoProposal(job)) return;
  // Loaded here: the persistence context builds the queue with this function, and these modules need the context.
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  const persistence = getPersistenceContext();
  if (job.kind === "line_proposal" && !isAutoInvoice(job)) {
    const [{ settleAutoProposal }, { bankDependencies }] = await Promise.all([import("../bank/auto-classify"), import("../bank/route-support")]);
    // Never throws: a refusal leaves the line in «Por revisar», with the answer kept as its proposal.
    return await settleAutoProposal(job, outcome, { ...bankDependencies(), readerSettings: persistence.profileRepository, chart: persistence.chartReader }) ? "settled" : undefined;
  }
  // The local reader, for the lines an automatic confirmation leaves in «Por revisar» and the category of a new supplier's invoice.
  const { createRuntimeWorkerStatementAi } = await import("../ai/worker-statement-ai");
  const classifier = createRuntimeWorkerStatementAi(persistence.workerQueue);
  if (job.kind === "invoice_read" || job.kind === "line_proposal") {
    const { settleInvoiceCategory, settleInvoiceReading } = await import("../invoices/invoice-reading");
    await (job.kind === "invoice_read" ? settleInvoiceReading : settleInvoiceCategory)(job, outcome, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      invoices: persistence.invoiceRepository,
      jobs: persistence.jobRepository,
      storage: persistence.storage,
      // The approval's stores, as the invoice routes use them, for an automatic entry (the business's auto-accept, AUT-4).
      transaction: persistence.transaction,
      codings: persistence.invoiceCodingRepository,
      headings: persistence.headingRepository,
      money: persistence.moneyRepository,
      ledger: persistence.ledgerStore,
      bank: persistence.bankRepository,
      readerSettings: persistence.profileRepository,
      classifier,
      chart: persistence.chartReader,
    });
    return;
  }
  const { settleStatementReading } = await import("../bank/statement-pdf");
  // The money, bank and ledger stores are there for an automatic confirmation (the business's auto-accept, AUT-4).
  await settleStatementReading(job, outcome, {
    tenancyRepository: persistence.tenancyRepository,
    money: persistence.moneyRepository,
    headings: persistence.headingRepository,
    templates: persistence.templateRepository,
    ledger: persistence.ledgerStore,
    bank: persistence.bankRepository,
    documents: persistence.documentRepository,
    profile: persistence.profileReader,
    chart: persistence.chartReader,
    readerSettings: persistence.profileRepository,
    readings: persistence.statementReadingRepository,
    accountDetails: persistence.accountDetailsRepository,
    documentRepository: persistence.documentRepository,
    storage: persistence.storage,
    classifier,
  });
};
