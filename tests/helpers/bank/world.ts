import { randomUUID } from "node:crypto";

import { createTestDatabase } from "../../../src/db/test-database";
import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { createHeadingRepository, importHeadings, listHeadings, type TemplateHeadingInput } from "../../../src/modules/accounting/heading-service";
import { createMoneyRepository, type Movement } from "../../../src/modules/accounting/money-repository";
import { createFinancialYear, createMoneyAccount, listMovements, type MoneyDependencies } from "../../../src/modules/accounting/money-service";
import { createPostgresHeadingRepository } from "../../../src/modules/accounting/postgres-heading-repository";
import { createPostgresMoneyRepository } from "../../../src/modules/accounting/postgres-money-repository";
import { createPostgresTemplateRepository } from "../../../src/modules/accounting/postgres-template-repository";
import { createDocumentRepository, type DocumentRepository } from "../../../src/modules/documents/document-service";
import { createPostgresDocumentRepository } from "../../../src/modules/documents/postgres-document-repository";
import { importStatement } from "../../../src/modules/accounting/statement-import-service";
import { createTemplateRepository } from "../../../src/modules/accounting/template-service";
import type { BankDependencies } from "../../../src/modules/bank/context";
import { createIsolatedMemoryBankRepository, createPostgresBankRepository, type BankRepository } from "../../../src/modules/bank/repository";
import type { LedgerStore } from "../../../src/modules/ledger/contract";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import type { OpenItem, OpenItemSource } from "../../../src/modules/registry/contract";
import { createInMemoryOnboardingRepository, type OnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { createPostgresOnboardingRepository } from "../../../src/modules/tenancy/postgres-tenancy-repository";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import type { AccountSheet } from "../../../src/modules/workbook/template-profile";
import { createApprovedBusiness } from "../business-fixtures";

export type BankMode = "memory" | "postgres";

const headingInputs: TemplateHeadingInput[] = [
  { position: 1, templateValue: "Sales", valueType: "text", group: "income", order: 1, blockedReason: null },
  { position: 2, templateValue: "Fuel", valueType: "text", group: "expenses", order: 2, blockedReason: null },
  { position: 3, templateValue: "Bank charges", valueType: "text", group: "expenses", order: 3, blockedReason: null },
];

/** A fake open item source: invented items, and it records what the bank tells it. */
export interface FakeSource extends OpenItemSource {
  items: OpenItem[];
  settledCalls: Array<{ itemId: string; allocatedPence: number; date: string }>;
}

export function fakeSource(source: string, items: OpenItem[]): FakeSource {
  const fake: FakeSource = {
    source,
    items,
    settledCalls: [],
    list: async () => fake.items.map((item) => ({ ...item })),
    settled: async (_businessId, itemId, allocatedPence, date) => {
      fake.settledCalls.push({ itemId, allocatedPence, date });
    },
  };
  return fake;
}

export interface BankWorld {
  mode: BankMode;
  tenancy: OnboardingRepository;
  bank: BankRepository;
  ledger: LedgerStore;
  documents: DocumentRepository;
  dependencies: BankDependencies & MoneyDependencies;
  identity: AuthIdentity;
  actorId: UserId;
  businessId: BusinessId;
  yearId: string;
  bankId: string;
  cashId: string;
  salesId: string;
  fuelId: string;
  chargesId: string;
  close(): Promise<void>;
}

/** One invented business with a 2026 year, a bank and a cash account, and three headings, on memory or PGlite. */
export async function createBankWorld(mode: BankMode, database?: Awaited<ReturnType<typeof createTestDatabase>>): Promise<BankWorld> {
  const suffix = randomUUID().slice(0, 8);
  const identity: AuthIdentity = { providerUserId: `bank-${suffix}`, email: `bank-${suffix}@example.test`, displayName: "Bank owner", emailVerified: true };
  const owned = mode === "postgres" ? database ?? (await createTestDatabase()) : null;
  const tenancy = owned ? createPostgresOnboardingRepository(owned.db) : createInMemoryOnboardingRepository();
  const headings = owned ? createPostgresHeadingRepository(owned.db) : createHeadingRepository();
  const templates = owned ? createPostgresTemplateRepository(owned.db) : createTemplateRepository();
  const money = owned ? createPostgresMoneyRepository(owned.db) : createMoneyRepository();
  const bank = owned ? createPostgresBankRepository(owned.db) : createIsolatedMemoryBankRepository();
  const documents = owned ? createPostgresDocumentRepository(owned.db) : createDocumentRepository();
  const ledger = createMemoryLedgerStore();
  const business = await createApprovedBusiness(tenancy, `Bank Books ${suffix}`, identity);
  const actorId = await tenancy.upsertUser(identity);
  const now = "2026-01-01T00:00:00.000Z";
  await importHeadings(business.id, headingInputs, identity, { tenancyRepository: tenancy, headings });
  const listed = await listHeadings(business.id, identity, { tenancyRepository: tenancy, headings });
  await templates.upsert({
    id: `template-${suffix}`, businessId: business.id, privateObjectKey: `business/${business.id}/template`, originalFileName: "Accounts.xlsx", sizeBytes: 1, checksum: "a".repeat(64),
    profile: { sheets: ["Main Bank", "Cash", "Second Bank"].map((name) => ({ name }) as AccountSheet), defects: [] }, uploadedBy: actorId, createdAt: now, updatedAt: now,
  });
  const dependencies: BankDependencies & MoneyDependencies = { tenancyRepository: tenancy, money, headings, templates, ledger, bank, documents };
  await createFinancialYear(business.id, { startDate: "2026-01-01", endDate: "2026-12-31" }, identity, dependencies);
  const yearId = (await money.listYears(business.id))[0].id;
  const bankAccount = await createMoneyAccount(business.id, { name: "Main bank", kind: "bank", sheetName: "Main Bank" }, identity, dependencies);
  const cashAccount = await createMoneyAccount(business.id, { name: "Till", kind: "cash", sheetName: "Cash" }, identity, dependencies);
  const byName = (name: string) => listed.find((heading) => heading.displayName === name)!.id;
  return {
    mode, tenancy, bank, ledger, documents, dependencies, identity, actorId, businessId: business.id, yearId, bankId: bankAccount.id, cashId: cashAccount.id,
    salesId: byName("Sales"), fuelId: byName("Fuel"), chargesId: byName("Bank charges"),
    close: async () => {
      if (owned && !database) await owned.close();
    },
  };
}


/** Imports one invented statement line and returns the movement it became. */
export async function importLine(world: BankWorld, date: string, description: string, amount: string, accountId = world.bankId): Promise<Movement> {
  const result = await importStatement(world.businessId, { accountId, csv: `Date,Description,Amount\n${date},${description},${amount}` }, world.identity, world.dependencies);
  if (result.imported !== 1) throw new Error("the invented line was not new");
  const years = await world.dependencies.money!.listYears(world.businessId);
  for (const year of years) {
    const found = (await listMovements(world.businessId, { yearId: year.id, accountId }, world.identity, world.dependencies)).find((movement) => movement.movementDate === date && movement.narrative === description);
    if (found) return found;
  }
  throw new Error("imported movement not found");
}
