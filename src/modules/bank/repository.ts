import { randomUUID } from "node:crypto";

import { and, asc, eq } from "drizzle-orm";

import type { Database } from "../../db/client";
import { allocations, codingRules, loans, statementPeriods } from "../../db/schema";
import { groupedBy, readTogether } from "../../db/read-once";
import { databaseForOperation, transactionWithDatabase } from "../../db/transaction-scope";
import { formatPence, parsePounds } from "../accounting/money";
import type { AccountKey } from "../ledger/contract";
import type { GstTreatment } from "../gst/contract";
import { settlingInDatabase, settlingInMemory, type Settling } from "../shared/settling";
import type { BusinessId, UserId } from "../tenancy/types";

/** Dates are ISO calendar dates; amounts are integer pence. */
export interface StatementPeriod {
  id: string;
  businessId: BusinessId;
  moneyAccountId: string;
  periodStart: string;
  periodEnd: string;
  /** Balances the statement gave; null when the file did not show them. */
  openingPence: number | null;
  closingPence: number | null;
  /** The owner confirmed the account was not used in this range. */
  noActivity: boolean;
  status: "open" | "reconciled";
  reconciledAt: string | null;
  reconciledBy: UserId | null;
  /** A PDF kept as evidence for this period. */
  documentId: string | null;
  sourceFileName: string | null;
  createdBy: UserId | null;
  createdAt: string;
  updatedAt: string;
}

export type RuleDirection = "in" | "out" | "any";

export interface CodingRule {
  id: string;
  businessId: BusinessId;
  descriptionContains: string;
  direction: RuleDirection;
  moneyAccountId: string | null;
  contactId: string | null;
  headingId: string | null;
  accountId: string | null;
  gstTreatment: GstTreatment | null;
  priority: number;
  isActive: boolean;
  deactivatedAt: string | null;
  createdBy: UserId | null;
  createdAt: string;
  updatedAt: string;
}

export interface Loan {
  id: string;
  businessId: BusinessId;
  lender: string;
  contactId: string | null;
  principalPence: number;
  drawnOn: string;
  /** Percent a year as the owner typed it, for example "6.5"; null when not known. */
  interestRate: string | null;
  documentId: string | null;
  isActive: boolean;
  closedOn: string | null;
  createdAt: string;
  updatedAt: string;
}

/** An allocation as stored; `amountPence` carries the sign of the movement (money out is negative). */
export interface StoredAllocation {
  id: string;
  businessId: BusinessId;
  movementId: string;
  source: string;
  itemId: string;
  account: AccountKey;
  /** The supplier or customer of the item, when the source says who it is; the creditors or debtors line of the posting carries it. */
  contactId?: string | null;
  amountPence: number;
  date: string;
  createdAt: string;
}

export interface BankRepository {
  transaction<T>(operation: () => Promise<T>): Promise<T>;
  /** A transaction in which nobody else settles anything of the business. */
  settling: Settling;

  createStatementPeriod(period: StatementPeriod): Promise<StatementPeriod>;
  updateStatementPeriod(period: StatementPeriod): Promise<StatementPeriod>;
  findStatementPeriod(businessId: BusinessId, id: string): Promise<StatementPeriod | null>;
  /** Ordered by start date, then end date. */
  listStatementPeriods(businessId: BusinessId, moneyAccountId?: string): Promise<StatementPeriod[]>;

  createRule(rule: CodingRule): Promise<CodingRule>;
  updateRule(rule: CodingRule): Promise<CodingRule>;
  findRule(businessId: BusinessId, id: string): Promise<CodingRule | null>;
  /** Highest priority first, then oldest first. */
  listRules(businessId: BusinessId): Promise<CodingRule[]>;

  /** Stores or replaces the allocation of one movement to one item and account. */
  saveAllocation(allocation: StoredAllocation): Promise<StoredAllocation>;
  deleteAllocation(businessId: BusinessId, id: string): Promise<void>;
  listAllocationsForItem(businessId: BusinessId, source: string, itemId: string): Promise<StoredAllocation[]>;
  listAllocationsForMovement(businessId: BusinessId, movementId: string): Promise<StoredAllocation[]>;
  listAllocations(businessId: BusinessId): Promise<StoredAllocation[]>;

  createLoan(loan: Loan): Promise<Loan>;
  updateLoan(loan: Loan): Promise<Loan>;
  findLoan(businessId: BusinessId, id: string): Promise<Loan | null>;
  listLoans(businessId: BusinessId): Promise<Loan[]>;
}

const byCreation = <T extends { createdAt: string; id: string }>(left: T, right: T) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);

// ---------------------------------------------------------------- memory

class MemoryBankRepository implements BankRepository {
  private periods = new Map<string, StatementPeriod>();
  private rules = new Map<string, CodingRule>();
  private allocated = new Map<string, StoredAllocation>();
  private loanMap = new Map<string, Loan>();
  private tail: Promise<void> = Promise.resolve();
  private depth = 0;

  readonly settling = settlingInMemory((operation) => this.transaction(operation));

  async transaction<T>(operation: () => Promise<T>): Promise<T> {
    // Re-entrant: a nested call joins the open one, as the PostgreSQL scope does.
    if (this.depth > 0) return operation();
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise((resolve) => { release = resolve; });
    await previous;
    const snapshot = structuredClone({ periods: this.periods, rules: this.rules, allocated: this.allocated, loanMap: this.loanMap });
    this.depth += 1;
    try {
      return await operation();
    } catch (error) {
      Object.assign(this, snapshot);
      throw error;
    } finally {
      this.depth -= 1;
      release();
    }
  }

  async createStatementPeriod(period: StatementPeriod): Promise<StatementPeriod> {
    for (const stored of this.periods.values()) {
      if (stored.businessId === period.businessId && stored.moneyAccountId === period.moneyAccountId && stored.periodStart === period.periodStart && stored.periodEnd === period.periodEnd) {
        throw new Error("statement period range exists");
      }
    }
    this.periods.set(period.id, { ...period });
    return { ...period };
  }

  async updateStatementPeriod(period: StatementPeriod): Promise<StatementPeriod> {
    if (this.periods.get(period.id)?.businessId !== period.businessId) throw new Error("statement period not found");
    this.periods.set(period.id, { ...period });
    return { ...period };
  }

  async findStatementPeriod(businessId: BusinessId, id: string): Promise<StatementPeriod | null> {
    const period = this.periods.get(id);
    return period?.businessId === businessId ? { ...period } : null;
  }

  async listStatementPeriods(businessId: BusinessId, moneyAccountId?: string): Promise<StatementPeriod[]> {
    return [...this.periods.values()]
      .filter((period) => period.businessId === businessId && (moneyAccountId === undefined || period.moneyAccountId === moneyAccountId))
      .sort((left, right) => left.periodStart.localeCompare(right.periodStart) || left.periodEnd.localeCompare(right.periodEnd) || left.id.localeCompare(right.id))
      .map((period) => ({ ...period }));
  }

  async createRule(rule: CodingRule): Promise<CodingRule> {
    this.rules.set(rule.id, { ...rule });
    return { ...rule };
  }

  async updateRule(rule: CodingRule): Promise<CodingRule> {
    if (this.rules.get(rule.id)?.businessId !== rule.businessId) throw new Error("rule not found");
    this.rules.set(rule.id, { ...rule });
    return { ...rule };
  }

  async findRule(businessId: BusinessId, id: string): Promise<CodingRule | null> {
    const rule = this.rules.get(id);
    return rule?.businessId === businessId ? { ...rule } : null;
  }

  async listRules(businessId: BusinessId): Promise<CodingRule[]> {
    return [...this.rules.values()].filter((rule) => rule.businessId === businessId).sort((left, right) => right.priority - left.priority).map((rule) => ({ ...rule }));
  }

  private allocationKey = (item: { businessId: string; movementId: string; source: string; itemId: string; account: string }) => JSON.stringify([item.businessId, item.movementId, item.source, item.itemId, item.account]);

  async saveAllocation(allocation: StoredAllocation): Promise<StoredAllocation> {
    const key = this.allocationKey(allocation);
    const existing = [...this.allocated.values()].find((stored) => this.allocationKey(stored) === key);
    const saved = { ...allocation, id: existing?.id ?? allocation.id, createdAt: existing?.createdAt ?? allocation.createdAt };
    this.allocated.set(saved.id, saved);
    return { ...saved };
  }

  async deleteAllocation(businessId: BusinessId, id: string): Promise<void> {
    if (this.allocated.get(id)?.businessId === businessId) this.allocated.delete(id);
  }

  async listAllocations(businessId: BusinessId): Promise<StoredAllocation[]> {
    return [...this.allocated.values()].filter((entry) => entry.businessId === businessId).map((entry) => ({ ...entry }));
  }

  async listAllocationsForItem(businessId: BusinessId, source: string, itemId: string): Promise<StoredAllocation[]> {
    return (await this.listAllocations(businessId)).filter((entry) => entry.source === source && entry.itemId === itemId);
  }

  async listAllocationsForMovement(businessId: BusinessId, movementId: string): Promise<StoredAllocation[]> {
    return (await this.listAllocations(businessId)).filter((entry) => entry.movementId === movementId);
  }

  async createLoan(loan: Loan): Promise<Loan> {
    this.loanMap.set(loan.id, { ...loan });
    return { ...loan };
  }

  async updateLoan(loan: Loan): Promise<Loan> {
    if (this.loanMap.get(loan.id)?.businessId !== loan.businessId) throw new Error("loan not found");
    this.loanMap.set(loan.id, { ...loan });
    return { ...loan };
  }

  async findLoan(businessId: BusinessId, id: string): Promise<Loan | null> {
    const loan = this.loanMap.get(id);
    return loan?.businessId === businessId ? { ...loan } : null;
  }

  async listLoans(businessId: BusinessId): Promise<Loan[]> {
    return [...this.loanMap.values()].filter((loan) => loan.businessId === businessId).map((loan) => ({ ...loan }));
  }
}

/** A repository of its own, for tests that need isolation. */
export function createIsolatedMemoryBankRepository(): BankRepository {
  return new MemoryBankRepository();
}

/**
 * The factory slot of the memory persistence context. It returns the process-wide repository, as the money rows do,
 * so the allocation reader and writer (built without arguments by the shared factory) see the same rows.
 */
export function createMemoryBankRepository(): BankRepository {
  return resolveDefaultBankRepository();
}

const BANK_REPOSITORY_KEY = Symbol.for("ledgerharbour.ss.bankRepository");
type GlobalState = typeof globalThis & { [key: symbol]: unknown };

/** The process-wide memory repository, as `resolveDefaultMoneyRepository` is for the money rows. */
export function resolveDefaultBankRepository(): BankRepository {
  const state = globalThis as GlobalState;
  const existing = state[BANK_REPOSITORY_KEY] as BankRepository | undefined;
  if (existing) return existing;
  const repository = createIsolatedMemoryBankRepository();
  Object.defineProperty(state, BANK_REPOSITORY_KEY, { configurable: false, enumerable: false, writable: false, value: repository });
  return repository;
}

// ---------------------------------------------------------------- PostgreSQL

const pence = (value: string | null): number | null => (value === null ? null : parsePounds(value));
const pounds = (value: number | null): string | null => (value === null ? null : formatPence(value));
const iso = (value: Date | null): string | null => value?.toISOString() ?? null;

function mapPeriod(row: typeof statementPeriods.$inferSelect): StatementPeriod {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    moneyAccountId: row.moneyAccountId,
    periodStart: row.periodStart,
    periodEnd: row.periodEnd,
    openingPence: pence(row.openingBalance),
    closingPence: pence(row.closingBalance),
    noActivity: row.noActivity,
    status: row.status as StatementPeriod["status"],
    reconciledAt: iso(row.reconciledAt),
    reconciledBy: row.reconciledBy as UserId | null,
    documentId: row.documentId,
    sourceFileName: row.sourceFileName,
    createdBy: row.createdBy as UserId | null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function periodColumns(period: StatementPeriod) {
  return {
    moneyAccountId: period.moneyAccountId,
    periodStart: period.periodStart,
    periodEnd: period.periodEnd,
    openingBalance: pounds(period.openingPence),
    closingBalance: pounds(period.closingPence),
    noActivity: period.noActivity,
    status: period.status,
    reconciledAt: period.reconciledAt === null ? null : new Date(period.reconciledAt),
    reconciledBy: period.reconciledBy,
    documentId: period.documentId,
    sourceFileName: period.sourceFileName,
    updatedAt: new Date(period.updatedAt),
  };
}

function mapRule(row: typeof codingRules.$inferSelect): CodingRule {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    descriptionContains: row.descriptionContains,
    direction: row.direction as RuleDirection,
    moneyAccountId: row.moneyAccountId,
    contactId: row.contactId,
    headingId: row.headingId,
    accountId: row.accountId,
    gstTreatment: row.gstTreatment as GstTreatment | null,
    priority: row.priority,
    isActive: row.isActive,
    deactivatedAt: iso(row.deactivatedAt),
    createdBy: row.createdBy as UserId | null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function ruleColumns(rule: CodingRule) {
  return {
    descriptionContains: rule.descriptionContains,
    direction: rule.direction,
    moneyAccountId: rule.moneyAccountId,
    contactId: rule.contactId,
    headingId: rule.headingId,
    accountId: rule.accountId,
    gstTreatment: rule.gstTreatment,
    priority: rule.priority,
    isActive: rule.isActive,
    deactivatedAt: rule.deactivatedAt === null ? null : new Date(rule.deactivatedAt),
    updatedAt: new Date(rule.updatedAt),
  };
}

function mapAllocation(row: typeof allocations.$inferSelect): StoredAllocation {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    movementId: row.movementId,
    source: row.source,
    itemId: row.itemId,
    account: row.accountKey,
    ...(row.contactId ? { contactId: row.contactId } : {}),
    amountPence: parsePounds(row.amount),
    date: row.allocationDate,
    createdAt: row.createdAt.toISOString(),
  };
}

function mapLoan(row: typeof loans.$inferSelect): Loan {
  return {
    id: row.id,
    businessId: row.businessId as BusinessId,
    lender: row.lender,
    contactId: row.contactId,
    principalPence: parsePounds(row.principal),
    drawnOn: row.drawnOn,
    interestRate: row.interestRate === null ? null : String(Number(row.interestRate)),
    documentId: row.documentId,
    isActive: row.isActive,
    closedOn: row.closedOn,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function loanColumns(loan: Loan) {
  return {
    lender: loan.lender,
    contactId: loan.contactId,
    principal: formatPence(loan.principalPence),
    drawnOn: loan.drawnOn,
    interestRate: loan.interestRate,
    documentId: loan.documentId,
    isActive: loan.isActive,
    closedOn: loan.closedOn,
    updatedAt: new Date(loan.updatedAt),
  };
}

function first<T>(rows: T[]): T {
  if (!rows[0]) throw new Error("row not found");
  return rows[0];
}

export function createPostgresBankRepository(database: Database): BankRepository {
  const db = () => databaseForOperation(database);
  return {
    transaction: <T>(operation: () => Promise<T>) => transactionWithDatabase(database, operation),
    settling: settlingInDatabase(database),

    async createStatementPeriod(period) {
      return mapPeriod(first(await db().insert(statementPeriods).values({
        ...periodColumns(period), id: period.id, businessId: period.businessId, createdBy: period.createdBy, createdAt: new Date(period.createdAt),
      }).returning()));
    },
    async updateStatementPeriod(period) {
      return mapPeriod(first(await db().update(statementPeriods).set(periodColumns(period))
        .where(and(eq(statementPeriods.id, period.id), eq(statementPeriods.businessId, period.businessId))).returning()));
    },
    async findStatementPeriod(businessId, id) {
      const [row] = await db().select().from(statementPeriods).where(and(eq(statementPeriods.id, id), eq(statementPeriods.businessId, businessId))).limit(1);
      return row ? mapPeriod(row) : null;
    },
    async listStatementPeriods(businessId, moneyAccountId) {
      return (await db().select().from(statementPeriods)
        .where(and(eq(statementPeriods.businessId, businessId), moneyAccountId === undefined ? undefined : eq(statementPeriods.moneyAccountId, moneyAccountId)))
        .orderBy(asc(statementPeriods.periodStart), asc(statementPeriods.periodEnd), asc(statementPeriods.id))).map(mapPeriod);
    },

    async createRule(rule) {
      return mapRule(first(await db().insert(codingRules).values({
        ...ruleColumns(rule), id: rule.id, businessId: rule.businessId, createdBy: rule.createdBy, createdAt: new Date(rule.createdAt),
      }).returning()));
    },
    async updateRule(rule) {
      return mapRule(first(await db().update(codingRules).set(ruleColumns(rule))
        .where(and(eq(codingRules.id, rule.id), eq(codingRules.businessId, rule.businessId))).returning()));
    },
    async findRule(businessId, id) {
      const [row] = await db().select().from(codingRules).where(and(eq(codingRules.id, id), eq(codingRules.businessId, businessId))).limit(1);
      return row ? mapRule(row) : null;
    },
    async listRules(businessId) {
      return (await db().select().from(codingRules).where(eq(codingRules.businessId, businessId)))
        .map(mapRule).sort((left, right) => right.priority - left.priority || byCreation(left, right));
    },

    async saveAllocation(allocation) {
      const values = {
        id: allocation.id,
        businessId: allocation.businessId,
        movementId: allocation.movementId,
        source: allocation.source,
        itemId: allocation.itemId,
        accountKey: allocation.account,
        contactId: allocation.contactId ?? null,
        amount: formatPence(allocation.amountPence),
        allocationDate: allocation.date,
        createdAt: new Date(allocation.createdAt),
      };
      return mapAllocation(first(await db().insert(allocations).values(values).onConflictDoUpdate({
        target: [allocations.businessId, allocations.movementId, allocations.source, allocations.itemId, allocations.accountKey],
        set: { amount: values.amount, allocationDate: values.allocationDate, contactId: values.contactId },
      }).returning()));
    },
    async deleteAllocation(businessId, id) {
      await db().delete(allocations).where(and(eq(allocations.businessId, businessId), eq(allocations.id, id)));
    },
    async listAllocations(businessId) {
      return (await db().select().from(allocations).where(eq(allocations.businessId, businessId))).map(mapAllocation).sort(byCreation);
    },
    async listAllocationsForItem(businessId, source, itemId) {
      const all = await readTogether(database, `allocations of items:${businessId}`, async () => groupedBy(await this.listAllocations(businessId), (row) => JSON.stringify([row.source, row.itemId])));
      if (all) return (all.get(JSON.stringify([source, itemId])) ?? []).map((row) => ({ ...row }));
      return (await db().select().from(allocations)
        .where(and(eq(allocations.businessId, businessId), eq(allocations.source, source), eq(allocations.itemId, itemId)))).map(mapAllocation).sort(byCreation);
    },
    async listAllocationsForMovement(businessId, movementId) {
      const all = await readTogether(database, `allocations of movements:${businessId}`, async () => groupedBy(await this.listAllocations(businessId), (row) => row.movementId));
      if (all) return (all.get(movementId) ?? []).map((row) => ({ ...row }));
      return (await db().select().from(allocations)
        .where(and(eq(allocations.businessId, businessId), eq(allocations.movementId, movementId)))).map(mapAllocation).sort(byCreation);
    },

    async createLoan(loan) {
      return mapLoan(first(await db().insert(loans).values({
        ...loanColumns(loan), id: loan.id, businessId: loan.businessId, createdAt: new Date(loan.createdAt),
      }).returning()));
    },
    async updateLoan(loan) {
      return mapLoan(first(await db().update(loans).set(loanColumns(loan))
        .where(and(eq(loans.id, loan.id), eq(loans.businessId, loan.businessId))).returning()));
    },
    async findLoan(businessId, id) {
      const [row] = await db().select().from(loans).where(and(eq(loans.id, id), eq(loans.businessId, businessId))).limit(1);
      return row ? mapLoan(row) : null;
    },
    async listLoans(businessId) {
      return (await db().select().from(loans).where(eq(loans.businessId, businessId))).map(mapLoan).sort(byCreation);
    },
  };
}

export const newBankId = () => randomUUID();
