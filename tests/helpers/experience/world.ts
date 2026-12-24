import { randomUUID } from "node:crypto";

import { createTestDatabase } from "../../../src/db/test-database";
import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { createFakeEmailSender } from "../../../src/modules/email/sender";
import { invitationRepositoryFor } from "../../../src/modules/experience/invitation-repository";
import type { ExperienceDependencies } from "../../../src/modules/experience/runtime";
import { ledgerDepsFrom } from "../../../src/modules/ledger/ledger-deps";
import { repairLedger } from "../../../src/modules/ledger/ledger-posting";
import { profileDependencies } from "../../../src/modules/profile/dependencies";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import type { CloseCheck, InboxSource, OpenItemSource } from "../../../src/modules/registry/contract";
import type { ReportDeps } from "../../../src/modules/reports/ledger-read";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../business-fixtures";

export type ExperienceMode = "memory" | "postgres";

export interface ExperienceWorld {
  mode: ExperienceMode;
  persistence: PersistenceContext;
  deps: ExperienceDependencies;
  owner: AuthIdentity;
  ownerId: UserId;
  businessId: BusinessId;
  close(): Promise<void>;
}

/** The dependencies of the owner's screens on one persistence context, a fixed day, and the registry parts the test passes in. */
export function experienceDependencies(persistence: PersistenceContext, today: string, parts: { inbox?: InboxSource[]; checks?: CloseCheck[]; sources?: OpenItemSource[] } = {}): ExperienceDependencies {
  const reports: ReportDeps = {
    ledger: persistence.ledgerStore,
    chart: persistence.chartReader,
    profile: persistence.profileReader,
    moneyAccounts: async (businessId) => (await persistence.moneyRepository.listAccounts(businessId)).map((account) => ({ id: account.id, name: account.name })),
    year: async (businessId, yearId) => persistence.moneyRepository.findYear(yearId, businessId),
  };
  return {
    tenancy: persistence.tenancyRepository,
    ledger: persistence.ledgerStore,
    money: persistence.moneyRepository,
    profile: persistence.profileReader,
    profileDependencies: { ...profileDependencies(), repository: persistence.profileRepository, tenancy: persistence.tenancyRepository, ledger: persistence.ledgerStore, chart: persistence.chartReader, today: () => today },
    headings: persistence.headingRepository,
    bank: { money: persistence.moneyRepository, bank: persistence.bankRepository },
    reports,
    inboxSources: async () => parts.inbox ?? [],
    openItemSources: async () => parts.sources ?? [],
    closeChecks: async () => parts.checks ?? [],
    repairBooks: (businessId) => repairLedger(businessId, ledgerDepsFrom(persistence, () => today)),
    documents: persistence.documentRepository,
    invoices: persistence.invoiceRepository,
    jobs: persistence.jobRepository,
    storage: persistence.storage,
    invitations: invitationRepositoryFor(persistence),
    email: createFakeEmailSender(),
    today: () => today,
  };
}

/** A business with an owner and nothing else: no year, no account, no entry. */
export async function createExperienceWorld(mode: ExperienceMode, today = "2026-12-07", parts: Parameters<typeof experienceDependencies>[2] = {}): Promise<ExperienceWorld> {
  const database = mode === "postgres" ? await createTestDatabase() : undefined;
  const persistence = createPersistenceContext(database ? { mode, database: database.db } : { mode });
  const owner: AuthIdentity = { providerUserId: `exp-${randomUUID().slice(0, 8)}`, email: `exp-${randomUUID().slice(0, 8)}@example.test`, displayName: "Owner", emailVerified: true };
  const business = await createApprovedBusiness(persistence.tenancyRepository, `Experience ${randomUUID().slice(0, 6)}`, owner);
  const ownerId = await persistence.tenancyRepository.upsertUser(owner);
  return { mode, persistence, deps: experienceDependencies(persistence, today, parts), owner, ownerId, businessId: business.id as BusinessId, close: async () => { await database?.close(); } };
}
