import type { WorkerJobEnd } from "./queue";

/**
 * What the app does when a worker job ends, before the queue marks it done or failed. Throwing keeps the job claimed,
 * so a result is never lost with the app's side half written. Only `statement_read` writes here: a line proposal and an
 * invoice read are answered to the request that waits for them.
 */
export const settleWorkerJob: WorkerJobEnd = async (job, outcome) => {
  if (job.kind !== "statement_read") return;
  // Loaded here: the persistence context builds the queue with this function, and the statement module needs the context.
  const [{ getPersistenceContext }, { settleStatementReading }] = await Promise.all([
    import("../persistence/repository-factory"),
    import("../bank/statement-pdf"),
  ]);
  const persistence = getPersistenceContext();
  await settleStatementReading(job, outcome, {
    tenancyRepository: persistence.tenancyRepository,
    readings: persistence.statementReadingRepository,
    accountDetails: persistence.accountDetailsRepository,
    documentRepository: persistence.documentRepository,
    storage: persistence.storage,
  });
};
