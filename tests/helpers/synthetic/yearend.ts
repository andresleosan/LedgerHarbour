import { randomUUID } from "node:crypto";

import type { FinancialYear } from "../../../src/modules/accounting/money-repository";
import type { Account, JournalLineInput, LedgerStore, SourceKind } from "../../../src/modules/ledger/contract";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { bankAccountKey, standardChart } from "../../../src/modules/ledger/standard-chart";
import type { PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { createDefaultProfileReader } from "../../../src/modules/profile/contract";
import type { Allocation, CloseCheck, OpenItem, OpenItemSource } from "../../../src/modules/registry/contract";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import type { YearEndDeps } from "../../../src/modules/yearend/deps";
import { createOpeningItemSource } from "../../../src/modules/yearend/opening-position";
import { syntheticBusiness } from "../synthetic-books";

/** The sole-trader standard chart plus three accounts the tests need: fines, part-private home costs and entertaining. */
export const TEST_CHART: Account[] = [
  ...standardChart("sole_trader"),
  { key: "expense.fines", name: "Fines and penalties", type: "expense", reportLine: "expenses.other", selfEmploymentField: 19, defaultGstTreatment: "outside_scope", taxTreatment: "not_allowable", parentKey: null },
  { key: "expense.home", name: "Home costs", type: "expense", reportLine: "expenses.premises", selfEmploymentField: 16, defaultGstTreatment: "standard", taxTreatment: "part_private", parentKey: null },
  { key: "expense.entertaining", name: "Entertaining", type: "expense", reportLine: "expenses.other", selfEmploymentField: 19, defaultGstTreatment: "standard", taxTreatment: "allowable", parentKey: null },
];

export const dr = (account: string, pence: number): JournalLineInput => ({ account, debitPence: pence, creditPence: 0 });
export const cr = (account: string, pence: number): JournalLineInput => ({ account, debitPence: 0, creditPence: pence });

export interface YearEndHarness {
  deps: YearEndDeps;
  ledger: LedgerStore;
  businessId: BusinessId;
  ownerId: string;
  yearId: string;
  bank: string;
  persistence: PersistenceContext;
  sources: OpenItem[];
  allocations: Allocation[];
  checks: CloseCheck[];
  invalidated: string[];
  post(date: string, sourceId: string, lines: JournalLineInput[], sourceKind?: SourceKind, narrative?: string): Promise<void>;
  /** A financial year after 2026, stored closed (only one year may be open) so pool and answer rows can reference it. */
  addYear(startDate: string, endDate: string, status?: FinancialYear["status"]): Promise<FinancialYear>;
}

/** A synthetic sole trader on the given persistence, with a memory ledger and hand-written open items, allocations and close checks. */
export async function yearEndHarness(persistence: PersistenceContext, overrides: Partial<YearEndDeps> = {}): Promise<YearEndHarness> {
  const books = await syntheticBusiness("S1", persistence);
  const ledger = createMemoryLedgerStore();
  const sources: OpenItem[] = [];
  const allocations: Allocation[] = [];
  const checks: CloseCheck[] = [];
  const invalidated: string[] = [];
  const source: OpenItemSource = { source: "purchase_invoice", list: async () => sources, settled: async () => {} };
  const bank = bankAccountKey(books.bankAccountId);
  const harness: YearEndHarness = {
    deps: {
      repository: persistence.yearEndRepository,
      ledger,
      chart: { listAccounts: async () => TEST_CHART, accountForHeading: async () => null },
      profile: createDefaultProfileReader(),
      money: persistence.moneyRepository,
      tenancy: persistence.tenancyRepository,
      allocations: { forItem: async (_business, sourceName, itemId) => allocations.filter((a) => a.source === sourceName && a.itemId === itemId), forMovement: async () => [] },
      openItemSources: () => [source, createOpeningItemSource(() => harness.deps)],
      closeChecks: () => checks,
      invalidatePacks: async (_business, yearId, reason) => { invalidated.push(`${yearId}:${reason}`); },
      ...overrides,
    },
    ledger,
    businessId: books.businessId,
    ownerId: books.ownerId,
    yearId: books.yearId,
    bank,
    persistence,
    sources,
    allocations,
    checks,
    invalidated,
    async post(date, sourceId, lines, sourceKind = "adjustment", narrative = sourceId) {
      await ledger.post({ businessId: books.businessId, sourceKind, sourceId, date, narrative, lines });
    },
    async addYear(startDate, endDate, status = "closed") {
      const now = new Date().toISOString();
      return persistence.moneyRepository.createYear({ id: randomUUID(), businessId: books.businessId, startDate, endDate, status, createdAt: now, updatedAt: now });
    },
  };
  return harness;
}
