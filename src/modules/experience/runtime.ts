import type { HeadingRepository } from "../accounting/heading-service";
import type { MoneyRepository } from "../accounting/money-repository";
import type { BankData } from "../bank/context";
import type { LedgerStore } from "../ledger/contract";
import type { ProfileReader } from "../profile/contract";
import type { ProfileDependencies } from "../profile/dependencies";
import type { ReportDeps } from "../reports/ledger-read";
import type { InboxSource, OpenItemSource } from "../registry/contract";
import type { DocumentRepository } from "../documents/document-service";
import type { InvoiceRepository } from "../invoices/invoice-service";
import type { JobRepository } from "../jobs/job-service";
import type { StorageAdapter } from "../documents/storage-adapter";
import type { EmailSender } from "../email/sender";
import type { CloseCheck } from "../registry/contract";
import type { InvitationRepository } from "./invitation-repository";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";

/** Everything the owner's screens read. Each is the runtime one unless a test passes its own. */
export interface ExperienceDependencies {
  tenancy: OnboardingRepository;
  ledger: LedgerStore;
  money: MoneyRepository;
  profile: ProfileReader;
  profileDependencies: ProfileDependencies;
  headings: HeadingRepository;
  bank: BankData;
  reports: ReportDeps;
  inboxSources(): Promise<readonly InboxSource[]>;
  openItemSources(): Promise<readonly OpenItemSource[]>;
  closeChecks(): Promise<readonly CloseCheck[]>;
  /** Enters in the books what a cut left out. */
  repairBooks(businessId: BusinessId): Promise<void>;
  documents: Pick<DocumentRepository, "listByBusinessId">;
  invoices: Pick<InvoiceRepository, "listByDocumentIds">;
  jobs: Pick<JobRepository, "listByDocumentIds">;
  storage: Pick<StorageAdapter, "get">;
  invitations: InvitationRepository;
  email: EmailSender;
  today(): string;
}

/**
 * The running persistence context and the composed registry. Both are loaded when called, not when this
 * file is imported: the registry imports every module's registration, and this module's registration is one of them.
 */
export async function runtimeExperienceDependencies(): Promise<ExperienceDependencies> {
  const [{ getPersistenceContext }, { profileDependencies }, { defaultReportDeps }, { invitationRepositoryFor }, { resolveEmailSender }] = await Promise.all([
    import("../persistence/repository-factory"),
    import("../profile/dependencies"),
    import("../reports/ledger-read"),
    import("./invitation-repository"),
    import("../email/sender"),
  ]);
  const persistence = getPersistenceContext();
  return {
    tenancy: persistence.tenancyRepository,
    ledger: persistence.ledgerStore,
    money: persistence.moneyRepository,
    profile: persistence.profileReader,
    profileDependencies: profileDependencies(),
    headings: persistence.headingRepository,
    bank: { money: persistence.moneyRepository, bank: persistence.bankRepository },
    reports: defaultReportDeps(),
    inboxSources: async () => (await import("../registry")).registry.inboxSources,
    openItemSources: async () => (await import("../registry")).registry.openItemSources,
    closeChecks: async () => (await import("../registry")).registry.closeChecks,
    repairBooks: async (businessId) => (await import("../ledger/ledger-posting")).repairLedger(businessId),
    documents: persistence.documentRepository,
    invoices: persistence.invoiceRepository,
    jobs: persistence.jobRepository,
    storage: persistence.storage,
    invitations: invitationRepositoryFor(persistence),
    email: resolveEmailSender(),
    today: () => new Date().toISOString().slice(0, 10),
  };
}
