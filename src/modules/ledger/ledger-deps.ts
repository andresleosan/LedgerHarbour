import type { HeadingRepository } from "../accounting/heading-service";
import type { MoneyRepository } from "../accounting/money-repository";
import type { BankRepository } from "../bank/repository";
import type { InvoiceCodingRepository } from "../invoices/invoice-coding-repository";
import type { InvoiceRepository } from "../invoices/invoice-service";
import type { PersistenceContext } from "../persistence/repository-factory";
import type { ProfileReader } from "../profile/contract";
import type { AllocationReader } from "../registry/contract";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { LedgerStore } from "./contract";
import type { LedgerRepository } from "./repository";

/** Everything the posting rules and the ledger services read. Tests build it by hand; the runtime builds it from the persistence context. */
export interface LedgerDeps {
  ledger: LedgerStore;
  repository: LedgerRepository;
  money: MoneyRepository;
  invoices: InvoiceRepository;
  codings: InvoiceCodingRepository;
  headings: HeadingRepository;
  profiles: ProfileReader;
  allocations: AllocationReader;
  /** The turn in which the books are written, and every allocation at once. */
  bank: Pick<BankRepository, "settling" | "listAllocations">;
  tenancy: OnboardingRepository;
  /** Today's date, ISO. Injected so tests do not depend on the clock. */
  today: () => string;
}

export function ledgerDepsFrom(context: PersistenceContext, today: () => string = () => new Date().toISOString().slice(0, 10)): LedgerDeps {
  return {
    ledger: context.ledgerStore,
    repository: context.ledgerRepository,
    money: context.moneyRepository,
    invoices: context.invoiceRepository,
    codings: context.invoiceCodingRepository,
    headings: context.headingRepository,
    profiles: context.profileReader,
    allocations: context.allocationReader,
    bank: context.bankRepository,
    tenancy: context.tenancyRepository,
    today,
  };
}

/** The runtime dependencies. The persistence factory is loaded on first use: it imports every module, this one included. */
export async function runtimeLedgerDeps(): Promise<LedgerDeps> {
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  return ledgerDepsFrom(getPersistenceContext());
}
