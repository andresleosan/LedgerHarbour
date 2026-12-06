import { randomUUID } from "node:crypto";

import { onTestFinished } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";

import { importHeadings, listHeadings } from "../../../src/modules/accounting/heading-service";
import type { MoneyRepository } from "../../../src/modules/accounting/money-repository";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { bankAccountKey, createStandardChartReader } from "../../../src/modules/ledger/standard-chart";
import type { LedgerStore } from "../../../src/modules/ledger/contract";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { defaultProfile, type ProfileAt, type ProfileReader } from "../../../src/modules/profile/contract";
import type { Allocation, AllocationReader, AllocationWriter, OpenItemSource } from "../../../src/modules/registry/contract";
import { createMemorySalesRepository } from "../../../src/modules/sales/memory-repository";
import { salesDependenciesFrom, type SalesDependencies } from "../../../src/modules/sales/context";
import { createSalesOpenItemSources } from "../../../src/modules/sales/open-items";
import type { SalesRepository } from "../../../src/modules/sales/repository";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { syntheticBusiness, type SyntheticKind } from "../synthetic-books";

export const SYNTHETIC_GST_NUMBER = "JE-GST-000123";

export function registeredProfile(overrides: Partial<ProfileAt["gst"]> = {}): ProfileAt {
  const base = defaultProfile();
  return { ...base, code: "S2", gst: { ...base.gst, registered: true, ...overrides } };
}

/** A profile reader that answers one fixed profile, or a registration that starts on a date. */
export function fixedProfileReader(profile: ProfileAt, registeredFrom?: string): ProfileReader {
  return {
    profileAt: async (_businessId, date) => (registeredFrom && date < registeredFrom ? defaultProfile() : profile),
  };
}

/**
 * Stands in for the bank's allocation reader and writer: it stores allocations and, like the real writer,
 * tells each source the total now allocated to the item.
 */
export function createFakeAllocations(sources: () => OpenItemSource[]): { reader: AllocationReader; writer: AllocationWriter; all: Allocation[]; clock: { date: string } } {
  const all: Allocation[] = [];
  const clock = { date: "2026-01-01" };
  const reader: AllocationReader = {
    forItem: async (businessId, source, itemId) => all.filter((allocation) => allocation.source === source && allocation.itemId === itemId),
    forMovement: async (businessId, movementId) => all.filter((allocation) => allocation.movementId === movementId),
  };
  const writer: AllocationWriter = {
    async allocate(businessId, movementId, parts) {
      const created: Allocation[] = [];
      for (const part of parts) {
        const source = sources().find((candidate) => candidate.source === part.source);
        if (!source) throw new Error(`unknown source ${part.source}`);
        const allocation: Allocation = { id: randomUUID(), movementId, source: part.source, itemId: part.itemId, account: "card_clearing", amountPence: part.amountPence, date: clock.date };
        all.push(allocation);
        created.push(allocation);
      }
      for (const part of parts) {
        const total = all.filter((allocation) => allocation.source === part.source && allocation.itemId === part.itemId).reduce((sum, allocation) => sum + allocation.amountPence, 0);
        await sources().find((candidate) => candidate.source === part.source)!.settled(businessId, part.itemId, total, clock.date);
      }
      return created;
    },
  };
  return { reader, writer, all, clock };
}

export interface SalesKit {
  persistence: PersistenceContext;
  businessId: BusinessId;
  ownerId: UserId;
  yearId: string;
  bankAccountId: string;
  cashAccountId: string;
  deps: SalesDependencies;
  ledger: LedgerStore;
  sales: SalesRepository;
  money: MoneyRepository;
  allocations: ReturnType<typeof createFakeAllocations>;
  sources: OpenItemSource[];
}

/**
 * A synthetic business wired for the sales services: a memory ledger that knows the standard chart, a fresh
 * sales repository, and fake allocations. `profile` decides whether the business is registered for GST.
 */
export const MODES = ["memory", "postgres"] as const;
export type KitMode = (typeof MODES)[number];

/**
 * A synthetic business wired for the sales services: a memory ledger that knows the standard chart, a sales
 * repository (memory or PGlite), and fake allocations. `profile` decides whether the business is registered for GST.
 */
export async function salesKit(kind: SyntheticKind = "S1", options: { profile?: ProfileReader; today?: string; sales?: SalesRepository; mode?: KitMode } = {}): Promise<SalesKit> {
  let persistence: PersistenceContext;
  if (options.mode === "postgres") {
    // The sales tables, the money tables and the tenancy tables are real PostgreSQL (PGlite); the ledger store is the memory one until the ledger task fills the PostgreSQL store.
    const database = await createTestDatabase();
    onTestFinished(() => database.close());
    persistence = createPersistenceContext({ mode: "postgres", database: database.db });
    const business = await syntheticBusiness(kind, persistence);
    for (const [key, name] of [["income.sales", "Sales"], ["income.other", "Other income"]]) {
      await database.execute(`INSERT INTO accounts (id, business_id, key, name, type, report_line) VALUES ('${randomUUID()}', '${business.businessId}', '${key}', '${name}', 'income', 'income.turnover');`);
    }
    return finishKit(persistence, business, options);
  }
  persistence = createPersistenceContext({ mode: "memory" });
  return finishKit(persistence, await syntheticBusiness(kind, persistence), options);
}

async function finishKit(
  persistence: PersistenceContext,
  business: Awaited<ReturnType<typeof syntheticBusiness>>,
  options: { profile?: ProfileReader; today?: string; sales?: SalesRepository },
): Promise<SalesKit> {
  const ledger = createMemoryLedgerStore({ chart: createStandardChartReader() });
  const sales = options.sales ?? (persistence.mode === "postgres" ? persistence.salesRepository : createMemorySalesRepository());
  const holder: { sources: OpenItemSource[] } = { sources: [] };
  const allocations = createFakeAllocations(() => holder.sources);
  const deps: SalesDependencies = {
    ...salesDependenciesFrom({ ...persistence, ledgerStore: ledger, salesRepository: sales, allocationReader: allocations.reader, allocationWriter: allocations.writer, chartReader: createStandardChartReader() }, {
      supplierGstNumber: async () => SYNTHETIC_GST_NUMBER,
      today: () => options.today ?? "2026-12-01",
    }),
    ...(options.profile ? { profile: options.profile } : {}),
  };
  holder.sources = createSalesOpenItemSources(() => deps);
  return { persistence, ...business, deps, ledger, sales, money: persistence.moneyRepository, allocations, sources: holder.sources };
}

/** Posts the bank side of an allocated receipt, as the bank workstream will: money in on the bank account, credited to the control account. */
export async function postBankReceipt(kit: SalesKit, movementId: string, date: string, pence: number, creditAccount: string, moneyAccountId: string = kit.bankAccountId): Promise<void> {
  await kit.ledger.post({
    businessId: kit.businessId,
    sourceKind: "movement",
    sourceId: movementId,
    date,
    narrative: "Bank receipt",
    lines: [
      { account: bankAccountKey(moneyAccountId), debitPence: pence, creditPence: 0 },
      { account: creditAccount, debitPence: 0, creditPence: pence },
    ],
  });
}

/** An income heading of the workbook, which the cash movement of cash takings is filed under. */
export async function salesHeadingId(kit: SalesKit): Promise<string> {
  const dependencies = { tenancyRepository: kit.persistence.tenancyRepository, headings: kit.persistence.headingRepository };
  await importHeadings(kit.businessId, [{ position: 1, templateValue: "Sales", valueType: "text", group: "income", order: 1, blockedReason: null }], kit.ownerId, dependencies);
  return (await listHeadings(kit.businessId, kit.ownerId, dependencies))[0].id;
}
