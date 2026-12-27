import { randomUUID } from "node:crypto";

import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { idFromClientKey, isClientKey, refuseSavedBefore } from "../shared/client-key";
import type { BusinessId, UserId } from "../tenancy/types";
import { HeadingError, requireHeadingCapability, resolveDefaultHeadingRepository, type HeadingRepository } from "./heading-service";
import { LedgerError, assertPeriodOpen, type LedgerStore } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import { emit, type DomainEvent } from "../registry/contract";
import { bankFor } from "../bank/payment-lines";
import type { BankRepository } from "../bank/repository";
import { formatPence, parsePounds } from "./money";
import { openingYearOf, openingsOf } from "./openings";
import {
  MONEY_ACCOUNT_KINDS,
  MONEY_ERROR_CODES,
  MOVEMENT_KINDS,
  MOVEMENT_ORIGINS,
  MoneyError,
  ANSWERED,
  answersBankLine,
  isTakingsCash,
  resolveDefaultMoneyRepository,
  type FinancialYear,
  type MoneyAccount,
  type MoneyAccountKind,
  type MoneyRepository,
  type Movement,
  type MovementKind,
  type MovementOrigin,
} from "./money-repository";
import { TemplateError, getTemplate, resolveDefaultTemplateRepository, type TemplateRepository } from "./template-service";
import { AUTO_ACCEPT_AUDIT } from "../worker/auto-accept";

export interface MoneyDependencies {
  tenancyRepository?: OnboardingRepository;
  money?: MoneyRepository;
  headings?: HeadingRepository;
  templates?: TemplateRepository;
  /** The ledger whose period locks guard every write; the runtime ledger when absent. */
  ledger?: LedgerStore;
  /** What each movement pays; the rows that go with `money` when absent (bankFor in ../bank/payment-lines.ts). */
  bank?: BankRepository;
  /** Asked once nobody else can place the line, just before it is written: throws when it is no longer as the person saw it. */
  stillWaits?: () => Promise<void>;
}

export interface MoneyAccountWithOpening extends MoneyAccount {
  /** Opening balance of the requested year; null when no year was asked for. */
  openingBalance: string | null;
}

export interface ManualMovementInput {
  accountId: string;
  date: string;
  narrative: string;
  headingId: string;
  amount: string;
  origin?: MovementOrigin;
}

/** What makes a create safe to send again when its answer was lost (see `shared/client-key`). */
export interface RepeatableRequest {
  /** The record's id is worked out from it: the same key again gives back the same record. */
  clientKey?: string;
  /** Tries whose answer was lost: one that did get through is told (`ALREADY_SAVED`) instead of making another. */
  previousKeys?: string[];
}

export type MovementChanges = Partial<Omit<ManualMovementInput, "origin">>;

/** A row written by a later task (invoice approval, statement import, transfers). */
export interface InternalMovementInput {
  /** Given only to a record that may be sent again; otherwise a new one. */
  id?: string;
  accountId: string;
  date: string;
  narrative: string;
  headingId: string | null;
  amount: string;
  origin: MovementOrigin;
  sourceInvoiceId?: string | null;
  sourceRef?: string | null;
  transferGroupId?: string | null;
  kind?: MovementKind;
  statementPeriodId?: string | null;
  codedByRuleId?: string | null;
}

/** Repositories already scoped to the caller's transaction, plus the authorized actor. */
export interface MovementWriteContext {
  businessId: BusinessId;
  actorId: UserId;
  tenancy: OnboardingRepository;
  money: MoneyRepository;
  headings: HeadingRepository;
  /** Asked before every write whether the date's period is locked; the runtime ledger when absent. */
  ledger?: LedgerStore;
  /** LH-082: the reader is writing by itself in the actor's name; every audit of the write says so. */
  byReader?: boolean;
}

/** Refuses, with `LedgerError("PERIOD_LOCKED")` and nothing saved, a write dated in a locked period. */
export async function assertMovementDateOpen(context: Pick<MovementWriteContext, "businessId" | "ledger">, date: string): Promise<void> {
  await assertPeriodOpen(context.ledger ?? resolveDefaultLedgerStore(), context.businessId, date);
}

/** Emits after the save, outside the money transaction, so handlers may read the repositories again. */
async function announce(context: { tenancy: OnboardingRepository; actorId: UserId }, events: DomainEvent[]): Promise<void> {
  for (const event of events) await emit(event, context.actorId, { tenancy: context.tenancy });
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function mapBoundaryError(error: unknown): Error {
  if (error instanceof MoneyError || error instanceof LedgerError || (error instanceof Error && error.name === "BankError")) return error;
  if ((error instanceof HeadingError || error instanceof TemplateError) && error.code in MONEY_ERROR_CODES) return new MoneyError(error.code as MoneyError["code"]);
  return new MoneyError(MONEY_ERROR_CODES.MONEY_REPOSITORY_CONFLICT);
}

function resolveDependencies(dependencies: MoneyDependencies) {
  return {
    tenancy: dependencies.tenancyRepository ?? defaultOnboardingRepository,
    money: dependencies.money ?? resolveDefaultMoneyRepository(),
    headings: dependencies.headings ?? resolveDefaultHeadingRepository(),
    templates: dependencies.templates ?? resolveDefaultTemplateRepository(),
    ledger: dependencies.ledger ?? resolveDefaultLedgerStore(),
  };
}

async function authorize(businessId: unknown, actor: OnboardingActor, dependencies: MoneyDependencies, capability: "read_finance" | "edit_finance") {
  const resolved = resolveDependencies(dependencies);
  const actorId = await resolveOnboardingActor(resolved.tenancy, actor);
  if (typeof businessId !== "string" || !businessId.trim()) throw new MoneyError(MONEY_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  try {
    await requireHeadingCapability(businessId as BusinessId, actorId, resolved.tenancy, capability);
  } catch (error) {
    throw mapBoundaryError(error);
  }
  return { ...resolved, businessId: businessId as BusinessId, actorId };
}

/** Runs a write in one money transaction, appending the audit event inside it. */
async function write<T>(
  context: Awaited<ReturnType<typeof authorize>>,
  operation: () => Promise<{ result: T; audit: { type: string; entityId: string; metadata?: Record<string, unknown> }[] }>,
): Promise<T> {
  try {
    return await context.money.transaction(async () => {
      const { result, audit } = await operation();
      for (const event of audit) await appendAudit(context, event);
      return result;
    });
  } catch (error) {
    throw mapBoundaryError(error);
  }
}

async function appendAudit(context: { tenancy: OnboardingRepository; businessId: BusinessId; actorId: UserId }, event: { type: string; entityId: string; metadata?: Record<string, unknown> }) {
  await context.tenancy.transaction((transaction) => transaction.appendAuditEvent({ businessId: context.businessId, actorId: context.actorId, ...event }));
}

async function read<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw mapBoundaryError(error);
  }
}

function isoDate(value: unknown, code: MoneyError["code"]): string {
  const match = typeof value === "string" ? ISO_DATE.exec(value) : null;
  if (!match) throw new MoneyError(code);
  const [year, month, day] = match.slice(1).map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) throw new MoneyError(code);
  return value as string;
}

function amount(value: unknown, allowZero: boolean): string {
  let pence: number;
  try {
    pence = parsePounds(value as string);
  } catch {
    throw new MoneyError(MONEY_ERROR_CODES.INVALID_AMOUNT);
  }
  if (!allowZero && pence === 0) throw new MoneyError(MONEY_ERROR_CODES.INVALID_AMOUNT);
  return formatPence(pence);
}

function text(value: unknown, max: number, code: MoneyError["code"]): string {
  const trimmed = typeof value === "string" ? value.trim() : "";
  if (!trimmed || trimmed.length > max) throw new MoneyError(code);
  return trimmed;
}

function id(value: unknown, code: MoneyError["code"]): string {
  if (typeof value !== "string" || !value) throw new MoneyError(code);
  return value;
}

const overlaps = (left: { startDate: string; endDate: string }, right: { startDate: string; endDate: string }) => left.startDate <= right.endDate && right.startDate <= left.endDate;

// ---------------------------------------------------------------- financial years

export async function listFinancialYears(businessId: BusinessId, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<FinancialYear[]> {
  const context = await authorize(businessId, actor, dependencies, "read_finance");
  return read(() => context.money.listYears(context.businessId));
}

function validateYearDates(startDate: unknown, endDate: unknown) {
  const start = isoDate(startDate, MONEY_ERROR_CODES.INVALID_FINANCIAL_YEAR);
  const end = isoDate(endDate, MONEY_ERROR_CODES.INVALID_FINANCIAL_YEAR);
  if (end <= start) throw new MoneyError(MONEY_ERROR_CODES.INVALID_FINANCIAL_YEAR);
  return { startDate: start, endDate: end };
}

async function assertNoOverlap(money: MoneyRepository, year: FinancialYear) {
  const others = (await money.listYears(year.businessId)).filter((stored) => stored.id !== year.id);
  if (others.some((stored) => overlaps(stored, year))) throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_OVERLAP);
  if (year.status === "open" && others.some((stored) => stored.status === "open")) throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_ALREADY_OPEN);
}

export async function createFinancialYear(businessId: BusinessId, input: { startDate: string; endDate: string }, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<FinancialYear> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  const dates = validateYearDates(input?.startDate, input?.endDate);
  const now = new Date().toISOString();
  const year: FinancialYear = { id: randomUUID(), businessId: context.businessId, ...dates, status: "open", createdAt: now, updatedAt: now };
  return write(context, async () => {
    await context.money.lockYears(context.businessId);
    await assertNoOverlap(context.money, year);
    const saved = await context.money.createYear(year);
    return { result: saved, audit: [{ type: "financial_year_created", entityId: saved.id }] };
  });
}

async function changeYear(
  businessId: BusinessId,
  yearId: string,
  actor: OnboardingActor,
  dependencies: MoneyDependencies,
  change: (year: FinancialYear, money: MoneyRepository) => Promise<{ year: FinancialYear; auditType: string } | null>,
): Promise<FinancialYear> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  return write(context, async () => {
    await context.money.lockYears(context.businessId);
    const current = typeof yearId === "string" ? await context.money.findYear(yearId, context.businessId) : null;
    if (!current) throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_NOT_FOUND);
    const changed = await change(current, context.money);
    if (!changed) return { result: current, audit: [] };
    const saved = await context.money.updateYear({ ...changed.year, updatedAt: new Date().toISOString() }, context.businessId);
    return { result: saved, audit: [{ type: changed.auditType, entityId: saved.id }] };
  });
}

export async function updateFinancialYearDates(businessId: BusinessId, yearId: string, input: { startDate?: string; endDate?: string }, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<FinancialYear> {
  if (input?.startDate === undefined && input?.endDate === undefined) throw new MoneyError(MONEY_ERROR_CODES.INVALID_FINANCIAL_YEAR);
  return changeYear(businessId, yearId, actor, dependencies, async (year, money) => {
    const next = { ...year, ...validateYearDates(input.startDate ?? year.startDate, input.endDate ?? year.endDate) };
    if ((await money.listMovements(year.businessId, year.id)).length > 0) throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_HAS_MOVEMENTS);
    await assertNoOverlap(money, next);
    return { year: next, auditType: "financial_year_dates_updated" };
  });
}

export async function closeFinancialYear(businessId: BusinessId, yearId: string, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<FinancialYear> {
  return changeYear(businessId, yearId, actor, dependencies, async (year) => year.status === "closed" ? null : { year: { ...year, status: "closed" }, auditType: "financial_year_closed" });
}

export async function reopenFinancialYear(businessId: BusinessId, yearId: string, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<FinancialYear> {
  return changeYear(businessId, yearId, actor, dependencies, async (year, money) => {
    if (year.status === "open") return null;
    const next: FinancialYear = { ...year, status: "open" };
    await assertNoOverlap(money, next);
    return { year: next, auditType: "financial_year_reopened" };
  });
}

// ---------------------------------------------------------------- money accounts

export async function listMoneyAccounts(businessId: BusinessId, options: { yearId?: string }, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<MoneyAccountWithOpening[]> {
  const context = await authorize(businessId, actor, dependencies, "read_finance");
  return read(async () => {
    const accounts = await context.money.listAccounts(context.businessId);
    if (options?.yearId === undefined) return accounts.map((account) => ({ ...account, openingBalance: null }));
    const year = await context.money.findYear(id(options.yearId, MONEY_ERROR_CODES.FINANCIAL_YEAR_NOT_FOUND), context.businessId);
    if (!year) throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_NOT_FOUND);
    const openings = await openingsOf(context.money, context.businessId, year);
    return accounts.map((account) => ({ ...account, openingBalance: openings.get(account.id) ?? "0.00" }));
  });
}

async function assertAccountFree(money: MoneyRepository, account: MoneyAccount) {
  if (!account.isActive) return;
  const others = (await money.listAccounts(account.businessId)).filter((stored) => stored.isActive && stored.id !== account.id);
  if (others.some((stored) => stored.name.toLowerCase() === account.name.toLowerCase())) throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_NAME_TAKEN);
  if (account.sheetName !== null && others.some((stored) => stored.sheetName === account.sheetName)) throw new MoneyError(MONEY_ERROR_CODES.SHEET_ALREADY_USED);
}

/** A sheet, when given, is one of the stored workbook's sheets. No workbook and no sheet is a valid account. */
async function checkedSheet(context: Awaited<ReturnType<typeof authorize>>, sheetName: unknown): Promise<string | null> {
  if (sheetName === null || sheetName === undefined) return null;
  if (typeof sheetName !== "string" || !sheetName || sheetName.length > 100) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MONEY_ACCOUNT);
  const template = await read(() => getTemplate(context.businessId, context.actorId, { tenancyRepository: context.tenancy, templates: context.templates }));
  if (!template?.sheets.some((sheet) => sheet.name === sheetName)) throw new MoneyError(MONEY_ERROR_CODES.UNKNOWN_TEMPLATE_SHEET);
  return sheetName;
}

export async function createMoneyAccount(businessId: BusinessId, input: { name: string; kind: MoneyAccountKind; sheetName?: string | null }, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<MoneyAccount> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  const name = text(input?.name, 100, MONEY_ERROR_CODES.INVALID_MONEY_ACCOUNT);
  if (!MONEY_ACCOUNT_KINDS.includes(input.kind)) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MONEY_ACCOUNT);
  const sheetName = await checkedSheet(context, input.sheetName);
  const now = new Date().toISOString();
  const account: MoneyAccount = { id: randomUUID(), businessId: context.businessId, name, kind: input.kind, sheetName, isActive: true, createdAt: now, updatedAt: now };
  return write(context, async () => {
    await assertAccountFree(context.money, account);
    const saved = await context.money.createAccount(account);
    return { result: saved, audit: [{ type: "money_account_created", entityId: saved.id }] };
  });
}

async function changeAccount(businessId: BusinessId, accountId: string, actor: OnboardingActor, dependencies: MoneyDependencies, change: (account: MoneyAccount) => { account: MoneyAccount; auditType: string }): Promise<MoneyAccount> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  return write(context, async () => {
    const current = typeof accountId === "string" ? await context.money.findAccount(accountId, context.businessId) : null;
    if (!current) throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_NOT_FOUND);
    const { account, auditType } = change(current);
    await assertAccountFree(context.money, account);
    const saved = await context.money.updateAccount({ ...account, updatedAt: new Date().toISOString() }, context.businessId);
    return { result: saved, audit: [{ type: auditType, entityId: saved.id }] };
  });
}

export async function renameMoneyAccount(businessId: BusinessId, accountId: string, name: string, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<MoneyAccount> {
  const trimmed = text(name, 100, MONEY_ERROR_CODES.INVALID_MONEY_ACCOUNT);
  return changeAccount(businessId, accountId, actor, dependencies, (account) => ({ account: { ...account, name: trimmed }, auditType: "money_account_renamed" }));
}

export async function setMoneyAccountActive(businessId: BusinessId, accountId: string, isActive: boolean, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<MoneyAccount> {
  if (typeof isActive !== "boolean") throw new MoneyError(MONEY_ERROR_CODES.INVALID_MONEY_ACCOUNT);
  return changeAccount(businessId, accountId, actor, dependencies, (account) => ({ account: { ...account, isActive }, auditType: isActive ? "money_account_activated" : "money_account_deactivated" }));
}

/** Gives an account a sheet of the stored workbook, or takes its sheet away with null. */
export async function setMoneyAccountSheet(businessId: BusinessId, accountId: string, sheetName: string | null, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<MoneyAccount> {
  const sheet = await checkedSheet(await authorize(businessId, actor, dependencies, "edit_finance"), sheetName);
  return changeAccount(businessId, accountId, actor, dependencies, (account) => ({ account: { ...account, sheetName: sheet }, auditType: "money_account_sheet_set" }));
}

export async function setOpeningBalance(businessId: BusinessId, accountId: string, yearId: string, value: string, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<MoneyAccountWithOpening> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  const openingBalance = amount(value, true);
  const saved = await write(context, async () => {
    const account = typeof accountId === "string" ? await context.money.findAccount(accountId, context.businessId) : null;
    if (!account) throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_NOT_FOUND);
    const year = typeof yearId === "string" ? await context.money.findYear(yearId, context.businessId) : null;
    if (!year) throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_NOT_FOUND);
    if (year.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
    const own = await openingYearOf(context.money, context.businessId, account.id);
    if (own && own.startDate < year.startDate) throw new MoneyError(MONEY_ERROR_CODES.OPENING_CARRIED);
    // The books begin with it on the first day of the year.
    await assertMovementDateOpen(context, year.startDate);
    await context.money.setOpening(context.businessId, account.id, year.id, openingBalance);
    return { result: { ...account, openingBalance }, audit: [{ type: "money_account_opening_balance_set", entityId: account.id, metadata: { financialYearId: year.id } }] };
  });
  await emit({ kind: "opening_balance_set", businessId: context.businessId, accountId }, context.actorId, { tenancy: context.tenancy });
  return saved;
}

// ---------------------------------------------------------------- movements

export async function listMovements(businessId: BusinessId, options: { yearId: string; accountId?: string }, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Movement[]> {
  const context = await authorize(businessId, actor, dependencies, "read_finance");
  return read(async () => {
    const year = typeof options?.yearId === "string" ? await context.money.findYear(options.yearId, context.businessId) : null;
    if (!year) throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_NOT_FOUND);
    if (options.accountId !== undefined && !(typeof options.accountId === "string" && await context.money.findAccount(options.accountId, context.businessId))) {
      throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_NOT_FOUND);
    }
    return context.money.listMovements(context.businessId, year.id, options.accountId);
  });
}

/** Validates one row against the business's years, accounts and headings; returns the stored fields. */
async function resolveRow(context: MovementWriteContext, row: InternalMovementInput) {
  if (!MOVEMENT_ORIGINS.includes(row?.origin)) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  const narrative = text(row.narrative, 200, MONEY_ERROR_CODES.INVALID_MOVEMENT);
  const value = amount(row.amount, false);
  const date = isoDate(row.date, MONEY_ERROR_CODES.INVALID_MOVEMENT);
  const sourceInvoiceId = row.sourceInvoiceId ?? null;
  if ((row.origin === "invoice") !== (sourceInvoiceId !== null)) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  if (row.kind !== undefined && !MOVEMENT_KINDS.includes(row.kind)) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  for (const optional of [sourceInvoiceId, row.sourceRef ?? null, row.transferGroupId ?? null]) {
    if (optional !== null && (typeof optional !== "string" || !optional || optional.length > 200)) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  }

  await assertMovementDateOpen(context, date);
  const year = (await context.money.listYears(context.businessId)).find((stored) => stored.startDate <= date && date <= stored.endDate);
  if (!year || year.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_OUTSIDE_OPEN_YEAR);
  const account = typeof row.accountId === "string" ? await context.money.findAccount(row.accountId, context.businessId) : null;
  if (!account) throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_NOT_FOUND);
  if (!account.isActive) throw new MoneyError(MONEY_ERROR_CODES.MONEY_ACCOUNT_INACTIVE);
  if (row.headingId === null || row.headingId === undefined) {
    if (row.origin !== "statement") throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  } else {
    const heading = typeof row.headingId === "string" ? await context.headings.findById(row.headingId, context.businessId) : null;
    if (!heading) throw new MoneyError(MONEY_ERROR_CODES.HEADING_NOT_FOUND);
    if (!heading.isActive || heading.blockedReason !== null) throw new MoneyError(MONEY_ERROR_CODES.HEADING_NOT_USABLE);
  }
  return {
    financialYearId: year.id,
    moneyAccountId: account.id,
    movementDate: date,
    narrative,
    headingId: row.headingId ?? null,
    amount: value,
    origin: row.origin,
    sourceInvoiceId,
    sourceRef: row.sourceRef ?? null,
    transferGroupId: row.transferGroupId ?? null,
    ...(row.kind && row.kind !== "ordinary" ? { kind: row.kind } : {}),
    ...(row.statementPeriodId ? { statementPeriodId: row.statementPeriodId } : {}),
    ...(row.codedByRuleId ? { codedByRuleId: row.codedByRuleId } : {}),
  };
}

const movementAudit = (type: string, movement: Movement) => ({ type, entityId: movement.id, metadata: { financialYearId: movement.financialYearId, moneyAccountId: movement.moneyAccountId } });

/**
 * Internal: inserts rows of any origin with the same validations as the public API.
 * The caller has authorized `edit_finance` and runs this inside `money.transaction`.
 */
export async function createMovementsInTransaction(context: MovementWriteContext, rows: InternalMovementInput[]): Promise<Movement[]> {
  if (!Array.isArray(rows)) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  const created: Movement[] = [];
  for (const row of rows) {
    const now = new Date().toISOString();
    const movement = await context.money.createMovement({ ...(await resolveRow(context, row)), id: row.id ?? randomUUID(), businessId: context.businessId, deletedAt: null, createdBy: context.actorId, createdAt: now, updatedAt: now });
    const audit = movementAudit("movement_created", movement);
    await appendAudit(context, context.byReader ? { ...audit, metadata: { ...audit.metadata, ...AUTO_ACCEPT_AUDIT } } : audit);
    created.push(movement);
  }
  return created;
}

async function softDelete(context: MovementWriteContext, movement: Movement): Promise<Movement> {
  await assertMovementDateOpen(context, movement.movementDate);
  const now = new Date().toISOString();
  const deleted = await context.money.updateMovement({ ...movement, deletedAt: now, updatedAt: now }, context.businessId);
  await appendAudit(context, movementAudit("movement_deleted", deleted));
  return deleted;
}

async function assertYearOpen(context: MovementWriteContext, movement: Movement) {
  const year = await context.money.findYear(movement.financialYearId, context.businessId);
  if (year?.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
}

/** Internal: soft-deletes the invoice's live movements. Same caller contract as `createMovementsInTransaction`. */
export async function removeInvoiceMovements(context: MovementWriteContext, invoiceId: string): Promise<number> {
  const current = await context.money.listInvoiceMovements(context.businessId, id(invoiceId, MONEY_ERROR_CODES.INVALID_MOVEMENT));
  for (const movement of current) {
    await assertYearOpen(context, movement);
    await softDelete(context, movement);
  }
  return current.length;
}

/**
 * The payment of an invoice that the import took for a line of the bank, of all it ever had in creation order: it marked every part,
 * so together they are the line. A later one in its place has its own part of each category, written once these were gone.
 */
function answeredPayment(all: readonly Movement[], answer: string): Movement[] {
  const marked = all.filter((movement) => movement.sourceRef === answer);
  const gone = marked[0]?.deletedAt ?? null;
  const next = marked.findIndex((movement, index) => marked.slice(0, index).some((earlier) => earlier.headingId === movement.headingId) || (gone !== null && movement.createdAt > gone));
  return next === -1 ? marked : marked.slice(0, next);
}
const penceOfAll = (movements: ReadonlyArray<Pick<Movement, "amount">>): number => movements.reduce((sum, movement) => sum + parsePounds(movement.amount), 0);

/**
 * Internal: replaces the invoice's live movements with `rows` (origin forced to invoice). A bank line that an earlier payment of the
 * same account and amount answered (`sourceRef`) is answered by the one in its place, all its parts: the next equal line is another payment.
 */
export async function replaceInvoiceMovements(context: MovementWriteContext, invoiceId: string, rows: Omit<InternalMovementInput, "origin" | "sourceInvoiceId" | "sourceRef">[]): Promise<Movement[]> {
  const live = await context.money.listInvoiceMovements(context.businessId, invoiceId);
  await removeInvoiceMovements(context, invoiceId);
  if (!Array.isArray(rows)) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  const all = rows.length === 0 ? [] : await context.money.listInvoiceMovements(context.businessId, invoiceId, true);
  const total = penceOfAll(rows.map((row) => ({ amount: amount(row.amount, false) })));
  // The one it had until now, before any that an earlier payment had.
  const sourceRef = [...live, ...all].map((movement) => movement.sourceRef).find((answer) => {
    const payment = answer === null ? [] : answeredPayment(all, answer);
    return payment.length > 0 && penceOfAll(payment) === total && rows.every((row) => row.accountId === payment[0].moneyAccountId);
  }) ?? null;
  return createMovementsInTransaction(context, rows.map((row) => ({ ...row, sourceRef, origin: "invoice", sourceInvoiceId: invoiceId })));
}

/**
 * Internal: the bank's own lines that these movements of an invoice, just taken out, had answered. The import kept nothing else of
 * them, so each comes back whole to «Por revisar», on the bank's day and with its reference: the same statement again finds it there.
 */
export async function restoreAnsweredLines(context: MovementWriteContext, invoiceId: string, gone: readonly Movement[]): Promise<string[]> {
  const parts = new Map<string, Movement[]>();
  for (const movement of gone) if (answersBankLine(movement)) parts.set(movement.sourceRef!, [...(parts.get(movement.sourceRef!) ?? []), movement]);
  const restored: string[] = [];
  for (const [answer, answeredBy] of parts) {
    const [mark, date, sourceRef] = ANSWERED.exec(answer)!;
    await assertMovementDateOpen(context, date);
    const year = (await context.money.listYears(context.businessId)).find((stored) => stored.startDate <= date && date <= stored.endDate);
    if (year?.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
    const { businessId } = context;
    const all = await context.money.listInvoiceMovements(businessId, invoiceId, true);
    // Whole, also when what stands in its place kept the mark of only some of its parts.
    const payment = answeredPayment(all, answer);
    const [{ moneyAccountId, narrative }] = answeredBy;
    // None of the invoice's answers it any more, the ones taken out before included: a later payment would take the mark from them (replaceInvoiceMovements).
    for (const movement of all) {
      if (movement.sourceRef === answer) await context.money.updateMovement({ ...movement, sourceRef: answer.slice(0, -mark.length) || null }, businessId);
    }
    if ((await context.money.listMovements(businessId, year.id, moneyAccountId)).some((movement) => movement.origin === "statement" && movement.sourceRef === sourceRef)) continue;
    const now = new Date().toISOString();
    const line = await context.money.createMovement({
      id: randomUUID(), businessId, financialYearId: year.id, moneyAccountId, movementDate: date, narrative, headingId: null,
      amount: formatPence(penceOfAll(payment)), origin: "statement",
      sourceInvoiceId: null, sourceRef, transferGroupId: null, deletedAt: null, createdBy: context.actorId, createdAt: now, updatedAt: now,
    });
    await appendAudit(context, movementAudit("movement_created", line));
    restored.push(line.id);
  }
  return restored;
}

async function findManualMovement(context: MovementWriteContext, movementId: string): Promise<Movement> {
  const movement = typeof movementId === "string" ? await context.money.findMovement(movementId, context.businessId) : null;
  if (!movement || movement.deletedAt !== null) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_NOT_FOUND);
  if (movement.origin !== "manual") throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
  if (movement.transferGroupId !== null) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
  await assertYearOpen(context, movement);
  await assertMovementDateOpen(context, movement.movementDate);
  return movement;
}

/**
 * Makes a record once per key. `stored` finds what a key made, gone or not; a request that lost a race to another with the same
 * key finds the record on its second look.
 */
async function onceByKey<T>(input: RepeatableRequest | undefined, stored: (key: string) => Promise<{ record: T; live: boolean } | null>, create: () => Promise<T>): Promise<T> {
  const key = input?.clientKey;
  if (key !== undefined && !isClientKey(key)) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  const repeated = key ? await stored(key) : null;
  if (repeated) return repeated.record;
  await refuseSavedBefore(input?.previousKeys, async (previous) => { const found = await stored(previous); return found?.live ? found.record : null; });
  try {
    return await create();
  } catch (error) {
    const other = key && error instanceof MoneyError && error.code === MONEY_ERROR_CODES.MONEY_REPOSITORY_CONFLICT ? await stored(key) : null;
    if (other) return other.record;
    throw error;
  }
}

export async function createMovement(businessId: BusinessId, input: ManualMovementInput & RepeatableRequest, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Movement> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  if ((input?.origin ?? "manual") !== "manual") throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
  // Only the documented fields: a transfer group, statement reference or invoice link is never taken from a caller.
  const { accountId, date, narrative, headingId, amount: value } = input ?? ({} as ManualMovementInput);
  const idOf = (key: string) => idFromClientKey(context.businessId, `movement:${key}`);
  const stored = async (key: string) => { const record = await context.money.findMovement(idOf(key), context.businessId); return record && { record, live: record.deletedAt === null }; };
  const saved = await onceByKey(input, stored, async () => {
    try {
      const id = input.clientKey === undefined ? {} : { id: idOf(input.clientKey) };
      return await context.money.transaction(async () => (await createMovementsInTransaction(context, [{ ...id, accountId, date, narrative, headingId, amount: value, origin: "manual" }]))[0]);
    } catch (error) {
      throw mapBoundaryError(error);
    }
  });
  // Said again for a repeated one too: the first try may have been cut before the books heard of it.
  if (saved.deletedAt === null) await announce(context, [{ kind: "movement_saved", businessId: context.businessId, movementId: saved.id }]);
  return saved;
}

export async function updateMovement(businessId: BusinessId, movementId: string, changes: MovementChanges, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Movement> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  const editable = ["accountId", "date", "narrative", "headingId", "amount"];
  if (typeof changes !== "object" || changes === null || !Object.keys(changes).some((key) => editable.includes(key))) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  let updated: Movement;
  try {
    const bank = await bankFor(context.money, dependencies.bank);
    updated = await context.money.transaction(async () => { await context.money.lockYears(context.businessId); return bank.settling(context.businessId, async () => {
      const current = await findManualMovement(context, movementId);
      // The day's takings would keep their own amount beside it, and the sale would be there twice.
      if (isTakingsCash(current)) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_FROM_TAKINGS);
      const fields = await resolveRow(context, {
        accountId: changes.accountId ?? current.moneyAccountId,
        date: changes.date ?? current.movementDate,
        narrative: changes.narrative ?? current.narrative,
        headingId: changes.headingId ?? current.headingId,
        amount: changes.amount ?? current.amount,
        origin: "manual",
      });
      // With another amount it would no longer pay what it pays, and would count again in its category beside it.
      if (fields.amount !== current.amount && (await bank.listAllocationsForMovement(context.businessId, current.id)).length > 0) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_PAYS);
      // The line of a statement it answered is still answered by it, and is a line of that account.
      if (fields.moneyAccountId !== current.moneyAccountId && answersBankLine(current)) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ANSWERS_BANK);
      fields.sourceRef = current.sourceRef;
      const saved = await context.money.updateMovement({ ...current, ...fields, updatedAt: new Date().toISOString() }, context.businessId);
      await appendAudit(context, movementAudit("movement_updated", saved));
      return saved;
    }); });
  } catch (error) {
    throw mapBoundaryError(error);
  }
  await announce(context, [{ kind: "movement_saved", businessId: context.businessId, movementId: updated.id }]);
  return updated;
}

export async function deleteMovement(businessId: BusinessId, movementId: string, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Movement> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  let deleted: Movement;
  try {
    deleted = await context.money.transaction(async () => {
      // One at a time with a statement coming in, which may be taking this very movement for one of its lines.
      await context.money.lockYears(context.businessId);
      const movement = await findManualMovement(context, movementId);
      // The import took it for the bank's own line and stored nothing else: without it that money would be nowhere.
      if (answersBankLine(movement) && !isTakingsCash(movement)) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ANSWERS_BANK);
      return softDelete(context, movement);
    });
  } catch (error) {
    throw mapBoundaryError(error);
  }
  await announce(context, [{ kind: "movement_deleted", businessId: context.businessId, movementId: deleted.id }]);
  return deleted;
}

// ---------------------------------------------------------------- transfers (LH-022)

export interface TransferInput {
  fromAccountId: string;
  toAccountId: string;
  date: string;
  /** Positive pounds; the from-account gets it negative, the to-account positive. */
  amount: string;
  headingId: string;
  narrative?: string;
}

export type TransferChanges = Partial<TransferInput>;

export interface Transfer {
  transferGroupId: string;
  from: Movement;
  to: Movement;
}

const DEFAULT_TRANSFER_NARRATIVE = "Transfer";

/** The two legs of a transfer, both with the same date, heading and narrative. */
function transferRows(input: TransferInput, transferGroupId: string): [InternalMovementInput, InternalMovementInput] {
  let pence: number;
  try {
    pence = parsePounds(input.amount);
  } catch {
    throw new MoneyError(MONEY_ERROR_CODES.INVALID_AMOUNT);
  }
  if (pence <= 0) throw new MoneyError(MONEY_ERROR_CODES.INVALID_AMOUNT);
  if (typeof input.headingId !== "string" || input.fromAccountId === input.toAccountId) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  if (input.narrative !== undefined && typeof input.narrative !== "string") throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  const narrative = input.narrative?.trim() || DEFAULT_TRANSFER_NARRATIVE;
  const leg = (accountId: string, value: number): InternalMovementInput => ({ accountId, date: input.date, narrative, headingId: input.headingId, amount: formatPence(value), origin: "manual", transferGroupId });
  return [leg(input.fromAccountId, -pence), leg(input.toAccountId, pence)];
}

const transferAudit = (type: string, transfer: Transfer) => ({ type, entityId: transfer.transferGroupId, metadata: { movementIds: [transfer.from.id, transfer.to.id] } });

async function liveTransferLegs(context: MovementWriteContext): Promise<Movement[]> {
  const legs: Movement[] = [];
  for (const year of await context.money.listYears(context.businessId)) {
    // Manual legs, and since LH-081 statement lines that became one leg of a transfer.
    legs.push(...(await context.money.listMovements(context.businessId, year.id)).filter((movement) => movement.transferGroupId !== null && (movement.origin === "manual" || movement.origin === "statement")));
  }
  return legs;
}

async function findTransfer(context: MovementWriteContext, transferGroupId: string): Promise<Transfer> {
  const legs = typeof transferGroupId === "string" && transferGroupId ? (await liveTransferLegs(context)).filter((movement) => movement.transferGroupId === transferGroupId) : [];
  const from = legs.find((movement) => movement.amount.startsWith("-"));
  const to = legs.find((movement) => !movement.amount.startsWith("-"));
  if (legs.length !== 2 || !from || !to) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_NOT_FOUND);
  await assertYearOpen(context, from);
  await assertYearOpen(context, to);
  await assertMovementDateOpen(context, from.movementDate);
  await assertMovementDateOpen(context, to.movementDate);
  return { transferGroupId, from, to };
}

async function transferWrite(businessId: BusinessId, actor: OnboardingActor, dependencies: MoneyDependencies, operation: (context: MovementWriteContext) => Promise<{ transfer: Transfer; auditType: string; events?: DomainEvent[] }>): Promise<Transfer> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  let outcome: { transfer: Transfer; auditType: string; events?: DomainEvent[] };
  try {
    outcome = await context.money.transaction(async () => {
      await context.money.lockYears(context.businessId);
      const result = await operation(context);
      await appendAudit(context, transferAudit(result.auditType, result.transfer));
      return result;
    });
  } catch (error) {
    throw mapBoundaryError(error);
  }
  // A statement leg of an undone transfer is not deleted: it is saved back as a line waiting for a category.
  await announce(context, [
    ...outcome.events ?? [],
    ...[outcome.transfer.from, outcome.transfer.to].map((leg): DomainEvent => ({ kind: leg.deletedAt === null ? "movement_saved" : "movement_deleted", businessId: context.businessId, movementId: leg.id })),
  ]);
  return outcome.transfer;
}

export async function createTransfer(businessId: BusinessId, input: TransferInput & RepeatableRequest, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Transfer> {
  const context = await authorize(businessId, actor, dependencies, "edit_finance");
  const idOf = (key: string, part: "group" | "from" | "to") => idFromClientKey(context.businessId, `transfer:${part}:${key}`);
  const stored = async (key: string) => {
    const [from, to] = [await context.money.findMovement(idOf(key, "from"), context.businessId), await context.money.findMovement(idOf(key, "to"), context.businessId)];
    return from && to && { record: { transferGroupId: idOf(key, "group"), from, to }, live: from.deletedAt === null };
  };
  const key = input?.clientKey;
  let made = false;
  const saved = await onceByKey(input, stored, () => transferWrite(businessId, actor, dependencies, async (context) => {
    const transferGroupId = key === undefined ? randomUUID() : idOf(key, "group");
    const rows = transferRows(input ?? ({} as TransferInput), transferGroupId);
    const [from, to] = await createMovementsInTransaction(context, key === undefined ? rows : [{ ...rows[0], id: idOf(key, "from") }, { ...rows[1], id: idOf(key, "to") }]);
    made = true;
    return { transfer: { transferGroupId, from, to }, auditType: "transfer_created" };
  }));
  // As for a movement: a repeated one may not have reached the books the first time.
  if (!made && saved.from.deletedAt === null) await announce(context, [{ kind: "movement_saved", businessId: context.businessId, movementId: saved.from.id }]);
  return saved;
}

export async function updateTransfer(businessId: BusinessId, transferGroupId: string, changes: TransferChanges, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Transfer> {
  const editable = ["fromAccountId", "toAccountId", "date", "amount", "headingId", "narrative"];
  if (typeof changes !== "object" || changes === null || !Object.keys(changes).some((key) => editable.includes(key))) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
  return transferWrite(businessId, actor, dependencies, async (context) => {
    const current = await findTransfer(context, transferGroupId);
    if (current.from.origin !== "manual" || current.to.origin !== "manual") throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
    const rows = transferRows({
      fromAccountId: changes.fromAccountId ?? current.from.moneyAccountId,
      toAccountId: changes.toAccountId ?? current.to.moneyAccountId,
      date: changes.date ?? current.from.movementDate,
      amount: changes.amount ?? current.to.amount,
      headingId: changes.headingId ?? current.from.headingId ?? "",
      narrative: changes.narrative ?? current.from.narrative,
    }, current.transferGroupId);
    const saved: Movement[] = [];
    for (const [leg, row] of [[current.from, rows[0]], [current.to, rows[1]]] as const) {
      const fields = await resolveRow(context, row);
      if (fields.moneyAccountId !== leg.moneyAccountId && answersBankLine(leg)) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ANSWERS_BANK);
      fields.sourceRef = leg.sourceRef;
      const movement = await context.money.updateMovement({ ...leg, ...fields, updatedAt: new Date().toISOString() }, context.businessId);
      await appendAudit(context, movementAudit("movement_updated", movement));
      saved.push(movement);
    }
    return { transfer: { transferGroupId: current.transferGroupId, from: saved[0], to: saved[1] }, auditType: "transfer_updated" };
  });
}

export async function deleteTransfer(businessId: BusinessId, transferGroupId: string, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Transfer> {
  return transferWrite(businessId, actor, dependencies, async (context) => {
    const current = await findTransfer(context, transferGroupId);
    if ([current.from, current.to].some((leg) => leg.origin === "manual" && answersBankLine(leg))) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ANSWERS_BANK);
    // A bank line is never deleted here: undoing the transfer sends it back to «Por revisar» (LH-081).
    const undo = async (leg: Movement) => leg.origin === "statement" ? unlinkStatementLeg(context, leg) : softDelete(context, leg);
    const from = await undo(current.from);
    const to = await undo(current.to);
    return {
      transfer: { transferGroupId: current.transferGroupId, from, to },
      auditType: "transfer_deleted",
      events: [{ kind: "transfer_unlinked", businessId: context.businessId, transferGroupId: current.transferGroupId, financialYearId: current.from.financialYearId }],
    };
  });
}

async function unlinkStatementLeg(context: MovementWriteContext, leg: Movement): Promise<Movement> {
  const saved = await context.money.updateMovement({ ...leg, headingId: null, transferGroupId: null, codedByRuleId: null, updatedAt: new Date().toISOString() }, context.businessId);
  await appendAudit(context, movementAudit("movement_updated", saved));
  return saved;
}

export interface StatementTransferInput {
  /** The statement line the owner marked as a transfer; it must be waiting for a category. */
  movementId: string;
  /** The owner's other account, where the other leg is. */
  accountId: string;
  headingId: string;
  /** The waiting statement line of the other account with the opposite amount, or null to add a movement there. */
  counterpartId: string | null;
}

/**
 * LH-081: makes a waiting statement line one leg of a transfer. The other leg is the given statement line of the
 * other account or, when there is none, a new movement there on the same date. Both legs take the heading the owner
 * chose; the ledger posts the pair as one transfer and drops the line's entry against suspense.
 */
export async function linkStatementTransfer(businessId: BusinessId, input: StatementTransferInput, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<Transfer> {
  return transferWrite(businessId, actor, dependencies, async (context) => (await bankFor(context.money, dependencies.bank)).settling(context.businessId, async () => {
    await dependencies.stillWaits?.();
    const line = await waitingStatementLine(context, input?.movementId, dependencies);
    if (typeof input.accountId !== "string" || input.accountId === line.moneyAccountId) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
    const pence = parsePounds(line.amount);
    const transferGroupId = randomUUID();
    let other: Movement;
    if (input.counterpartId !== null) {
      const counterpart = await waitingStatementLine(context, input.counterpartId, dependencies);
      // Same day only: the ledger posts a transfer as one entry on one date.
      if (counterpart.moneyAccountId !== input.accountId || parsePounds(counterpart.amount) !== -pence || counterpart.movementDate !== line.movementDate || counterpart.financialYearId !== line.financialYearId) throw new MoneyError(MONEY_ERROR_CODES.INVALID_MOVEMENT);
      other = await linkStatementLeg(context, counterpart, input.headingId, transferGroupId);
    } else {
      [other] = await createMovementsInTransaction(context, [{ accountId: input.accountId, date: line.movementDate, narrative: line.narrative, headingId: input.headingId, amount: formatPence(-pence), origin: "manual", transferGroupId }]);
    }
    const linked = await linkStatementLeg(context, line, input.headingId, transferGroupId);
    const [from, to] = pence < 0 ? [linked, other] : [other, linked];
    return { transfer: { transferGroupId, from, to }, auditType: "transfer_created" };
  }));
}

async function waitingStatementLine(context: MovementWriteContext, movementId: unknown, dependencies: MoneyDependencies): Promise<Movement> {
  const movement = typeof movementId === "string" && movementId ? await context.money.findMovement(movementId, context.businessId) : null;
  if (!movement || movement.deletedAt !== null) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_NOT_FOUND);
  if (movement.origin !== "statement" || movement.headingId !== null || movement.transferGroupId !== null || (movement.kind ?? "ordinary") !== "ordinary") throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
  // The books post a transfer from its two legs alone: what one of them paid would never reach them.
  if ((await (await bankFor(context.money, dependencies.bank)).listAllocationsForMovement(context.businessId, movement.id)).length > 0) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
  await assertYearOpen(context, movement);
  return movement;
}

/** Checks the heading, the account and the dates as any new row, then keeps the bank's own amount, date and text. */
async function linkStatementLeg(context: MovementWriteContext, leg: Movement, headingId: string, transferGroupId: string): Promise<Movement> {
  await resolveRow(context, { accountId: leg.moneyAccountId, date: leg.movementDate, narrative: leg.narrative, headingId, amount: leg.amount, origin: "statement", sourceRef: leg.sourceRef, transferGroupId });
  // Only while it still waits: a second request for the same line fails here and its whole transaction is undone.
  const saved = await context.money.linkWaitingStatementLine(leg.id, context.businessId, { headingId, transferGroupId, updatedAt: new Date().toISOString() });
  if (!saved) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_ORIGIN_NOT_EDITABLE);
  await appendAudit(context, movementAudit("movement_updated", saved));
  return saved;
}

/** The heading of the most recently created live transfer while it is still usable; null otherwise. */
export async function suggestTransferHeading(businessId: BusinessId, actor: OnboardingActor, dependencies: MoneyDependencies = {}): Promise<{ headingId: string | null }> {
  const context = await authorize(businessId, actor, dependencies, "read_finance");
  return read(async () => {
    let latest: Movement | null = null;
    for (const leg of await liveTransferLegs(context)) if (!latest || leg.createdAt >= latest.createdAt) latest = leg;
    const heading = latest?.headingId ? await context.headings.findById(latest.headingId, context.businessId) : null;
    return { headingId: heading && heading.isActive && heading.blockedReason === null ? heading.id : null };
  });
}
