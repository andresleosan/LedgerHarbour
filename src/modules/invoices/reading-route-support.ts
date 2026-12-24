import { getPersistenceContext } from "../persistence/repository-factory";
import type { InvoiceReadingDependencies } from "./invoice-reading";

/** The reading routes' repositories, of the configured persistence mode. */
export function invoiceReadingDependencies(): InvoiceReadingDependencies {
  const persistence = getPersistenceContext();
  return {
    tenancyRepository: persistence.tenancyRepository,
    documentRepository: persistence.documentRepository,
    invoices: persistence.invoiceRepository,
    jobs: persistence.jobRepository,
    storage: persistence.storage,
    workerQueue: persistence.workerQueue,
  };
}
