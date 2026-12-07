import type { ExportDependencies } from "../accounting/export-service";
import type { MoneyRepository } from "../accounting/money-repository";
import type { DocumentRepository } from "../documents/document-service";
import type { StorageAdapter } from "../documents/storage-adapter";
import type { GstDependencies } from "../gst/deps";
import type { LedgerStore } from "../ledger/contract";
import { ledgerDepsFrom, type LedgerDeps } from "../ledger/ledger-deps";
import type { PayrollRepository } from "../payroll/repository";
import { getPersistenceContext, type PersistenceContext } from "../persistence/repository-factory";
import type { ProfileDependencies } from "../profile/dependencies";
import { resolveEmailSender } from "../email/sender";
import type { ReportDeps } from "../reports";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { YearEndDeps } from "../yearend/deps";
import { yearEndDepsFor } from "../yearend/runtime";
import type { FilingRepository } from "./repository";
import type { PackBuilder } from "./builder";
import type { PackKind } from "./types";

/** Everything the filing packs read and write, so tests and the runtime wire the same code. */
export interface FilingDeps {
  repository: FilingRepository;
  tenancy: OnboardingRepository;
  yearEnd: YearEndDeps;
  gst: Pick<GstDependencies, "ledger" | "profiles" | "allocations" | "repository">;
  reports: ReportDeps;
  ledger: LedgerDeps;
  payroll: PayrollRepository;
  profile: ProfileDependencies;
  documents: DocumentRepository;
  storage: StorageAdapter;
  money: MoneyRepository;
  /** What the accountant's workbook export reads. */
  workbook: ExportDependencies;
  /** Today as an ISO date. */
  today: () => string;
  /** Replaces the builder of a kind: the test seam of the framework. */
  builders?: Partial<Record<PackKind, PackBuilder>>;
}

function reportDepsFor(persistence: PersistenceContext): ReportDeps {
  return {
    ledger: persistence.ledgerStore,
    chart: persistence.chartReader,
    profile: persistence.profileReader,
    moneyAccounts: async (businessId) => (await persistence.moneyRepository.listAccounts(businessId)).map((account) => ({ id: account.id, name: account.name })),
    year: async (businessId, yearId) => persistence.moneyRepository.findYear(yearId, businessId),
  };
}

/**
 * The dependencies of a persistence context. `ledger` swaps the ledger store everywhere it is read, which a test needs
 * when it posts into a memory ledger beside a PostgreSQL context.
 */
export function filingDepsFor(persistence: PersistenceContext, options: { ledger?: LedgerStore; today?: () => string } = {}): FilingDeps {
  const today = options.today ?? (() => new Date().toISOString().slice(0, 10));
  const store = options.ledger ?? persistence.ledgerStore;
  const yearEnd = { ...yearEndDepsFor(persistence), ledger: store };
  return {
    repository: persistence.filingRepository,
    tenancy: persistence.tenancyRepository,
    yearEnd,
    gst: { ledger: store, profiles: persistence.profileReader, allocations: persistence.allocationReader, repository: persistence.gstRepository },
    reports: { ...reportDepsFor(persistence), ledger: store },
    ledger: { ...ledgerDepsFrom(persistence, today), ledger: store },
    payroll: persistence.payrollRepository,
    profile: { repository: persistence.profileRepository, tenancy: persistence.tenancyRepository, ledger: store, chart: persistence.chartReader, email: resolveEmailSender(), today },
    documents: persistence.documentRepository,
    storage: persistence.storage,
    money: persistence.moneyRepository,
    workbook: { tenancyRepository: persistence.tenancyRepository, money: persistence.moneyRepository, headings: persistence.headingRepository, templates: persistence.templateRepository, storage: persistence.storage, ledger: store },
    today,
  };
}

export const runtimeFilingDeps = (): FilingDeps => filingDepsFor(getPersistenceContext());
