import { randomUUID } from "node:crypto";

import { createTestDatabase } from "../../../src/db/test-database";
import { filingDepsFor, type FilingDeps } from "../../../src/modules/filings/deps";
import type { BuiltPack } from "../../../src/modules/filings/types";
import type { LedgerStore } from "../../../src/modules/ledger/contract";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import type { MembershipRole } from "../../../src/modules/permissions/roles";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { syntheticBusiness, type SyntheticKind } from "../synthetic-books";
import { profileDepsFor, writeSyntheticProfile } from "./profile";

export type FilingMode = { persistence: PersistenceContext; close: () => Promise<void> };
export type CreateMode = () => Promise<FilingMode>;

/** The two persistence modes every filing test runs on (NFR-2). */
export const MODES: Array<[string, CreateMode]> = [
  ["memory", async () => ({ persistence: createPersistenceContext({ mode: "memory" }), close: async () => {} })],
  ["postgres", async () => {
    const database = await createTestDatabase();
    return { persistence: createPersistenceContext({ mode: "postgres", database: database.db }), close: database.close };
  }],
];

export interface FilingHarness {
  persistence: PersistenceContext;
  deps: FilingDeps;
  ledger: LedgerStore;
  businessId: BusinessId;
  ownerId: UserId;
  yearId: string;
  bankAccountId: string;
  /** Adds a member with a role and returns their user id. */
  addMember(role: MembershipRole): Promise<UserId>;
}

/**
 * A synthetic business of a kind on a persistence context, its profile written, with a memory ledger standing in for the
 * context's own (the PostgreSQL ledger needs accounts seeded) and year-end close checks that all pass.
 */
export async function filingHarness(kind: SyntheticKind, mode: FilingMode, options: { today?: string } = {}): Promise<FilingHarness> {
  const { persistence } = mode;
  const books = await syntheticBusiness(kind, persistence);
  const ledger = createMemoryLedgerStore();
  const today = options.today ?? "2027-01-10";
  const deps = filingDepsFor(persistence, { ledger, today: () => today });
  deps.yearEnd.closeChecks = () => [];
  await writeSyntheticProfile(kind, persistence, books, profileDepsFor(persistence, today));
  return {
    persistence, deps, ledger, ...books,
    async addMember(role) {
      const suffix = randomUUID().slice(0, 8);
      const userId = await persistence.tenancyRepository.upsertUser({ providerUserId: `filing-${role}-${suffix}`, email: `filing-${role}-${suffix}@example.test`, displayName: `Filing ${role}`, emailVerified: true });
      await persistence.tenancyRepository.createMembership({ membershipId: randomUUID(), userId, businessId: books.businessId, role, isActive: true, status: "active" });
      return userId;
    },
  };
}

/** A small pack whose figures the test chooses: the fake builder of the framework tests. */
export function fakeBuilt(figures: Array<[string, number]>, extra: Partial<BuiltPack> = {}): BuiltPack {
  return {
    title: "Test pack",
    figures: figures.map(([key, value]) => ({ key, label: key, kind: "pence" as const, value })),
    blocks: [{ type: "heading", text: "Test pack", level: 1 }],
    csvRows: [["Field", "Value"], ...figures.map(([key, value]) => [key, String(value)])],
    ruleRows: [], evidenceIds: [], officialUrl: "https://example.test/form", payByDate: null, payPence: null, financialYearId: null, warnings: [], blockers: [], identifiers: "none",
    ...extra,
  };
}
