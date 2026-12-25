import { randomUUID } from "node:crypto";

import type { OnboardingActor } from "../tenancy/business-service";
import { emit } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";
import {
  BANK_ERROR_CODES, BankError, addDays, appendAudit, authorizeBank, guarded, isIsoDate, movementsInRange, penceOf,
  type BankData, type BankDependencies,
} from "./context";
import { followEarlierStatement, mayOpenAccount, openFromStatement } from "./opening-from-statement";
import type { StatementPeriod } from "./repository";

export interface DateRange {
  from: string;
  to: string;
}

export interface Reconciliation {
  period: StatementPeriod;
  /** Sum of the account's live movements dated within the period, in pence. */
  movementsPence: number;
  /** Opening plus movements; null when the statement gave no opening balance. */
  expectedClosingPence: number | null;
  /** The statement's closing balance less the expected one; 0 means the period ties. Null when a balance is missing. */
  differencePence: number | null;
  ties: boolean;
  /** On the list, when the balances are missing: whether the opening one would say what the account, which has none, began with. */
  startsAccount?: boolean;
}

/** Opening balance plus movements against the statement's closing balance (BNK-1). Movements count by date, so overlapping statements never count a line twice. */
export async function reconcile(data: BankData, businessId: BusinessId, period: StatementPeriod): Promise<Reconciliation> {
  const movements = await movementsInRange(data, businessId, { from: period.periodStart, to: period.periodEnd }, period.moneyAccountId);
  const movementsPence = movements.reduce((sum, movement) => sum + penceOf(movement), 0);
  const known = period.openingPence !== null && period.closingPence !== null;
  const expectedClosingPence = period.openingPence === null ? null : period.openingPence + movementsPence;
  const differencePence = known ? period.closingPence! - expectedClosingPence! : null;
  return { period, movementsPence, expectedClosingPence, differencePence, ties: differencePence === 0 };
}

/** Dates between two bounds that no statement period covers, as ranges. Periods may overlap. */
export function uncoveredRanges(periods: ReadonlyArray<Pick<StatementPeriod, "periodStart" | "periodEnd">>, range: DateRange): DateRange[] {
  const sorted = periods.filter((period) => period.periodEnd >= range.from && period.periodStart <= range.to).sort((left, right) => left.periodStart.localeCompare(right.periodStart));
  const gaps: DateRange[] = [];
  let next = range.from;
  for (const period of sorted) {
    if (period.periodStart > next) gaps.push({ from: next, to: addDays(period.periodStart, -1) });
    const after = addDays(period.periodEnd, 1);
    if (after > next) next = after;
  }
  if (next <= range.to) gaps.push({ from: next, to: range.to });
  return gaps;
}

function assertRange(range: unknown): DateRange {
  const { from, to } = (range ?? {}) as Partial<DateRange>;
  if (!isIsoDate(from) || !isIsoDate(to) || to < from) throw new BankError(BANK_ERROR_CODES.INVALID_RANGE);
  return { from, to };
}

async function requireAccount(data: BankData, businessId: BusinessId, accountId: string, kind?: "bank" | "cash") {
  const account = typeof accountId === "string" ? await data.money.findAccount(accountId, businessId) : null;
  if (!account) throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_FOUND);
  if (kind === "bank" && account.kind !== "bank") throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_BANK);
  if (kind === "cash" && account.kind !== "cash") throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_CASH);
  return account;
}

async function requirePeriod(data: BankData, businessId: BusinessId, periodId: string): Promise<StatementPeriod> {
  const period = typeof periodId === "string" ? await data.bank.findStatementPeriod(businessId, periodId) : null;
  if (!period) throw new BankError(BANK_ERROR_CODES.PERIOD_NOT_FOUND);
  return period;
}

export async function listStatementPeriods(businessId: BusinessId, accountId: string | undefined, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Reconciliation[]> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    if (accountId !== undefined) await requireAccount(context, context.businessId, accountId);
    const periods = await context.bank.listStatementPeriods(context.businessId, accountId);
    return Promise.all(periods.map(async (period) => ({
      ...await reconcile(context, context.businessId, period),
      ...(period.openingPence === null && !period.noActivity && await mayOpenAccount(context, context.businessId, period) ? { startsAccount: true } : {}),
    })));
  });
}

export async function getReconciliation(businessId: BusinessId, periodId: string, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Reconciliation> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => reconcile(context, context.businessId, await requirePeriod(context, context.businessId, periodId)));
}

/**
 * Fills the balances a statement showed when the file had none. A reconciled period is left alone. With `setOpening`, the
 * account begins with the opening one if this is its first statement, as it does when the file brings them.
 */
export async function setStatementBalances(businessId: BusinessId, periodId: string, balances: { openingPence: number; closingPence: number; setOpening?: boolean }, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Reconciliation> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    if (!Number.isSafeInteger(balances?.openingPence) || !Number.isSafeInteger(balances?.closingPence)) throw new BankError(BANK_ERROR_CODES.INVALID_BALANCE);
    let opened = false;
    const saved = await context.money.transaction(() => context.bank.transaction(async () => {
      // As an import does: two statements of the account at once would both be its first.
      await context.money.lockYears(context.businessId);
      const period = await requirePeriod(context, context.businessId, periodId);
      if (period.status !== "open") throw new BankError(BANK_ERROR_CODES.PERIOD_NOT_OPEN);
      const written = await context.bank.updateStatementPeriod({ ...period, openingPence: balances.openingPence, closingPence: balances.closingPence, updatedAt: new Date().toISOString() });
      await appendAudit(context, { type: "statement_balances_set", entityId: written.id, metadata: { moneyAccountId: written.moneyAccountId } });
      const books = { ...context, events: () => context.tenancy.transaction((tenancy) => tenancy.listAuditEvents(context.businessId)), audit: async (event: Parameters<typeof appendAudit>[1]) => { opened = true; await appendAudit(context, event); } };
      await followEarlierStatement(books, context.businessId, written.moneyAccountId);
      if (balances.setOpening === true) await openFromStatement(books, context.businessId, written.moneyAccountId, written);
      return written;
    }));
    if (opened) await emit({ kind: "opening_balance_set", businessId: context.businessId, accountId: saved.moneyAccountId }, context.actorId, { tenancy: context.tenancy });
    return reconcile(context, context.businessId, saved);
  });
}

/** Marks a period reconciled; refused with the difference when it does not tie (BNK-1). */
export async function markStatementPeriodReconciled(businessId: BusinessId, periodId: string, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<Reconciliation> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    const period = await requirePeriod(context, context.businessId, periodId);
    if (period.noActivity) throw new BankError(BANK_ERROR_CODES.PERIOD_NOT_OPEN);
    const result = await reconcile(context, context.businessId, period);
    if (result.differencePence === null) throw new BankError(BANK_ERROR_CODES.BALANCES_MISSING);
    if (!result.ties) throw new BankError(BANK_ERROR_CODES.PERIOD_DOES_NOT_TIE);
    if (period.status === "reconciled") return result;
    const now = new Date().toISOString();
    const saved = await context.bank.updateStatementPeriod({ ...period, status: "reconciled", reconciledAt: now, reconciledBy: context.actorId, updatedAt: now });
    await appendAudit(context, { type: "statement_period_reconciled", entityId: saved.id, metadata: { moneyAccountId: saved.moneyAccountId, periodStart: saved.periodStart, periodEnd: saved.periodEnd } });
    return { ...result, period: saved };
  });
}

export interface AccountCoverage {
  accountId: string;
  range: DateRange | null;
  gaps: DateRange[];
}

/** Which dates of a bank account no statement covers (BNK-2). The range defaults to the first statement start through the last statement end. */
export async function getAccountCoverage(businessId: BusinessId, accountId: string, range: DateRange | undefined, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<AccountCoverage> {
  const context = await authorizeBank(businessId, actor, dependencies, "read_finance");
  return guarded(async () => {
    await requireAccount(context, context.businessId, accountId);
    return accountCoverage(context, context.businessId, accountId, range === undefined ? undefined : assertRange(range));
  });
}

export async function accountCoverage(data: BankData, businessId: BusinessId, accountId: string, range?: DateRange): Promise<AccountCoverage> {
  const periods = await data.bank.listStatementPeriods(businessId, accountId);
  const bounds = range ?? (periods.length === 0 ? null : { from: periods[0].periodStart, to: periods.reduce((latest, period) => (period.periodEnd > latest ? period.periodEnd : latest), periods[0].periodEnd) });
  return { accountId, range: bounds, gaps: bounds ? uncoveredRanges(periods, bounds) : [] };
}

/** The owner confirms a bank account was not used in a range; it then counts as covered (BNK-2). */
export async function confirmAccountUnused(businessId: BusinessId, accountId: string, range: DateRange, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<StatementPeriod> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    const { from, to } = assertRange(range);
    await requireAccount(context, context.businessId, accountId, "bank");
    if ((await movementsInRange(context, context.businessId, { from, to }, accountId)).length > 0) throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_UNUSED);
    const existing = (await context.bank.listStatementPeriods(context.businessId, accountId)).find((period) => period.periodStart === from && period.periodEnd === to);
    if (existing) throw new BankError(BANK_ERROR_CODES.RANGE_ALREADY_RECORDED);
    const now = new Date().toISOString();
    const saved = await context.bank.createStatementPeriod({
      id: randomUUID(), businessId: context.businessId, moneyAccountId: accountId, periodStart: from, periodEnd: to, openingPence: null, closingPence: null,
      noActivity: true, status: "open", reconciledAt: null, reconciledBy: null, documentId: null, sourceFileName: null, createdBy: context.actorId, createdAt: now, updatedAt: now,
    });
    await appendAudit(context, { type: "account_confirmed_unused", entityId: accountId, metadata: { from, to } });
    return saved;
  });
}

/** Keeps a PDF statement as evidence for a period (EVI-3). Nothing is read from it and no movement is created. */
export async function attachStatementEvidence(businessId: BusinessId, periodId: string, documentId: string, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<StatementPeriod> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    const period = await requirePeriod(context, context.businessId, periodId);
    const document = typeof documentId === "string" && context.documents ? await context.documents.findById(documentId) : null;
    if (!document || document.businessId !== context.businessId) throw new BankError(BANK_ERROR_CODES.DOCUMENT_NOT_FOUND);
    if (document.originalMimeType !== "application/pdf") throw new BankError(BANK_ERROR_CODES.DOCUMENT_NOT_PDF);
    const saved = await context.bank.updateStatementPeriod({ ...period, documentId: document.id, updatedAt: new Date().toISOString() });
    await appendAudit(context, { type: "statement_evidence_attached", entityId: saved.id, metadata: { documentId: document.id } });
    return saved;
  });
}
