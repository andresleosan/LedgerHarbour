import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import type { Database } from "../../db/client";
import { accounts, headingAccountMap } from "../../db/schema";
import { databaseForOperation } from "../../db/transaction-scope";
import type { BusinessId } from "../tenancy/types";
import { standardRows, type StoredAccount } from "./account-seed";
import type { AccountKey } from "./contract";
import { insertAccountsIfMissing, mapAccountRow } from "./postgres-accounts";

export type LedgerLegalForm = "sole_trader" | "company" | "partnership";

/** The chart of accounts and the mapping of template headings to it, in memory or in PostgreSQL. */
export interface LedgerRepository {
  /** Adds the standard accounts of the legal form the business lacks; accounts already there are left alone. */
  ensureChart(businessId: BusinessId, legalForm: LedgerLegalForm): Promise<void>;
  /** Every account of the business, bank accounts included, in chart order. */
  listAccounts(businessId: BusinessId): Promise<StoredAccount[]>;
  findAccount(businessId: BusinessId, key: AccountKey): Promise<StoredAccount | null>;
  /** The parent, when given, must already exist. */
  insertAccount(businessId: BusinessId, account: StoredAccount): Promise<StoredAccount>;
  renameAccount(businessId: BusinessId, key: AccountKey, name: string): Promise<StoredAccount | null>;
  /** Heading id to account key. */
  listHeadingMap(businessId: BusinessId): Promise<Map<string, AccountKey>>;
  /** `null` removes the mapping. */
  setHeadingAccount(businessId: BusinessId, headingId: string, key: AccountKey | null): Promise<void>;
}

interface MemoryBook {
  accounts: Map<AccountKey, StoredAccount>;
  headings: Map<string, AccountKey>;
}

export interface InMemoryLedgerRepository extends LedgerRepository {
  readonly books: Map<BusinessId, MemoryBook>;
}

/** A repository of its own, for tests that must not see other tests' books. */
export function createIsolatedMemoryLedgerRepository(): InMemoryLedgerRepository {
  const books = new Map<BusinessId, MemoryBook>();
  const book = (businessId: BusinessId): MemoryBook => {
    let existing = books.get(businessId);
    if (!existing) {
      existing = { accounts: new Map(), headings: new Map() };
      books.set(businessId, existing);
    }
    return existing;
  };
  const ordered = (rows: Iterable<StoredAccount>) => [...rows].sort((left, right) => left.sortOrder - right.sortOrder || left.key.localeCompare(right.key)).map((row) => ({ ...row }));
  return {
    books,
    async ensureChart(businessId, legalForm) {
      const { accounts: stored } = book(businessId);
      for (const row of standardRows(legalForm)) if (!stored.has(row.key)) stored.set(row.key, row);
    },
    async listAccounts(businessId) {
      return ordered(book(businessId).accounts.values());
    },
    async findAccount(businessId, key) {
      const row = book(businessId).accounts.get(key);
      return row ? { ...row } : null;
    },
    async insertAccount(businessId, account) {
      const { accounts: stored } = book(businessId);
      if (stored.has(account.key) || (account.parentKey !== null && !stored.has(account.parentKey))) throw new Error("Account conflict.");
      stored.set(account.key, { ...account });
      return { ...account };
    },
    async renameAccount(businessId, key, name) {
      const row = book(businessId).accounts.get(key);
      if (!row) return null;
      row.name = name;
      return { ...row };
    },
    async listHeadingMap(businessId) {
      return new Map(book(businessId).headings);
    },
    async setHeadingAccount(businessId, headingId, key) {
      const { headings } = book(businessId);
      if (key === null) headings.delete(headingId);
      else headings.set(headingId, key);
    },
  };
}

const MEMORY_KEY = Symbol.for("ledgerharbour.ss.ledgerRepository");
type GlobalState = typeof globalThis & { [key: symbol]: unknown };

/** The process-wide memory repository the default (memory) persistence context uses; books are keyed by business. */
export function createMemoryLedgerRepository(): LedgerRepository {
  const state = globalThis as GlobalState;
  const existing = state[MEMORY_KEY] as LedgerRepository | undefined;
  if (existing && typeof existing.listAccounts === "function") return existing;
  const repository = createIsolatedMemoryLedgerRepository();
  Object.defineProperty(state, MEMORY_KEY, { configurable: false, enumerable: false, writable: false, value: repository });
  return repository;
}

export function createPostgresLedgerRepository(database: Database): LedgerRepository {
  const db = () => databaseForOperation(database);
  return {
    async ensureChart(businessId, legalForm) {
      const present = new Set((await db().select({ key: accounts.key }).from(accounts).where(eq(accounts.businessId, businessId))).map((row) => row.key));
      const missing = standardRows(legalForm).filter((row) => !present.has(row.key));
      if (missing.length > 0) await insertAccountsIfMissing(db(), businessId, missing);
    },
    async listAccounts(businessId) {
      return (await db().select().from(accounts).where(eq(accounts.businessId, businessId)).orderBy(asc(accounts.sortOrder), asc(accounts.key))).map(mapAccountRow);
    },
    async findAccount(businessId, key) {
      const [row] = await db().select().from(accounts).where(and(eq(accounts.businessId, businessId), eq(accounts.key, key))).limit(1);
      return row ? mapAccountRow(row) : null;
    },
    async insertAccount(businessId, account) {
      const [row] = await db().insert(accounts).values({
        id: randomUUID(),
        businessId,
        key: account.key,
        name: account.name,
        type: account.type,
        reportLine: account.reportLine,
        selfEmploymentField: account.selfEmploymentField,
        defaultGstTreatment: account.defaultGstTreatment,
        taxTreatment: account.taxTreatment,
        parentKey: account.parentKey,
        isSystem: account.isSystem,
        isActive: account.isActive,
        sortOrder: account.sortOrder,
      }).returning();
      return mapAccountRow(row);
    },
    async renameAccount(businessId, key, name) {
      const [row] = await db().update(accounts).set({ name, updatedAt: new Date() }).where(and(eq(accounts.businessId, businessId), eq(accounts.key, key))).returning();
      return row ? mapAccountRow(row) : null;
    },
    async listHeadingMap(businessId) {
      const rows = await db().select({ headingId: headingAccountMap.headingId, key: accounts.key }).from(headingAccountMap)
        .innerJoin(accounts, and(eq(accounts.businessId, headingAccountMap.businessId), eq(accounts.id, headingAccountMap.accountId)))
        .where(eq(headingAccountMap.businessId, businessId));
      return new Map(rows.map((row) => [row.headingId, row.key]));
    },
    async setHeadingAccount(businessId, headingId, key) {
      if (key === null) {
        await db().delete(headingAccountMap).where(and(eq(headingAccountMap.businessId, businessId), eq(headingAccountMap.headingId, headingId)));
        return;
      }
      const [account] = await db().select({ id: accounts.id }).from(accounts).where(and(eq(accounts.businessId, businessId), eq(accounts.key, key))).limit(1);
      if (!account) throw new Error("Account not found.");
      await db().insert(headingAccountMap).values({ id: randomUUID(), businessId, headingId, accountId: account.id })
        .onConflictDoUpdate({ target: [headingAccountMap.businessId, headingAccountMap.headingId], set: { accountId: account.id } });
    },
  };
}
