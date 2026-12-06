import { randomUUID } from "node:crypto";

import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { Account, AccountKey, JournalEntry, JournalLineInput, SourceKind } from "./contract";
import { LedgerServiceError, requireLedgerCapability } from "./ledger-access";
import { runtimeLedgerDeps, type LedgerDeps } from "./ledger-deps";
import { CONTROL } from "./standard-chart";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isCalendarDate(value: unknown): value is string {
  const match = typeof value === "string" ? ISO_DATE.exec(value) : null;
  if (!match) return false;
  const [year, month, day] = match.slice(1).map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
}

function dayBefore(date: string): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() - 1);
  return moved.toISOString().slice(0, 10);
}

function requireText(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) throw new LedgerServiceError("INVALID_REQUEST");
  return value.trim();
}

// ------------------------------------------------------------------ trial balance (LED-10)

export interface TrialBalanceRow {
  account: Account;
  /** Signed pence, debit positive. */
  openingPence: number;
  movementPence: number;
  closingPence: number;
}

export interface UnmappedHeading {
  id: string;
  name: string;
  group: string;
}

/** The rows, plus the template headings no account is mapped to yet (LED-6). */
export type TrialBalance = TrialBalanceRow[] & { unmappedHeadings: UnmappedHeading[] };

function placeholderAccount(key: AccountKey): Account {
  return { key, name: key, type: "asset", reportLine: "assets.current", selfEmploymentField: null, defaultGstTreatment: "outside_scope", taxTreatment: "allowable", parentKey: null };
}

/**
 * Opening, movement and closing per account for a period; it always sums to zero. Balances run from the
 * start of the books: an account's opening is everything before `from`. Accounts with nothing to show are left out.
 */
export async function trialBalance(businessId: BusinessId, range: { from?: string; to: string }, deps?: LedgerDeps): Promise<TrialBalance> {
  const d = deps ?? (await runtimeLedgerDeps());
  const opening = range.from ? await d.ledger.balances(businessId, { to: dayBefore(range.from) }) : new Map<AccountKey, number>();
  const movement = await d.ledger.balances(businessId, range.from ? { from: range.from, to: range.to } : { to: range.to });
  const profile = await d.profiles.profileAt(businessId, range.to);
  await d.repository.ensureChart(businessId, profile.legalForm);
  const stored = await d.repository.listAccounts(businessId);
  const byKey = new Map<AccountKey, Account>(stored.map((account) => [account.key, account]));
  const keys = [...new Set([...opening.keys(), ...movement.keys()])];
  const order = new Map(stored.map((account, index) => [account.key, index]));
  const rows = keys
    .map((key): TrialBalanceRow => {
      const openingPence = opening.get(key) ?? 0;
      const movementPence = movement.get(key) ?? 0;
      return { account: byKey.get(key) ?? placeholderAccount(key), openingPence, movementPence, closingPence: openingPence + movementPence };
    })
    .filter((row) => row.openingPence !== 0 || row.movementPence !== 0 || row.closingPence !== 0)
    .sort((left, right) => (order.get(left.account.key) ?? Number.MAX_SAFE_INTEGER) - (order.get(right.account.key) ?? Number.MAX_SAFE_INTEGER) || left.account.key.localeCompare(right.account.key));
  const mapped = await d.repository.listHeadingMap(businessId);
  const unmappedHeadings = (await d.headings.listByBusinessId(businessId))
    .filter((heading) => heading.isActive && heading.blockedReason === null && !mapped.has(heading.id))
    .map((heading) => ({ id: heading.id, name: heading.displayName, group: heading.group }));
  return Object.assign(rows, { unmappedHeadings });
}

// ------------------------------------------------------------------ manual adjustments (LED-9)

export type AdjustmentInput =
  | { kind: "move"; date: string; fromAccount: AccountKey; toAccount: AccountKey; amountPence: number; explanation: string; documentId?: string }
  | { kind: "off_bank"; date: string; account: AccountKey; direction: "cost" | "income"; amountPence: number; explanation: string; documentId?: string };

const DEBIT_NATURE = new Set<Account["type"]>(["expense", "cost_of_sales", "asset"]);

async function categoryOf(d: LedgerDeps, businessId: BusinessId, key: unknown): Promise<Account> {
  if (typeof key !== "string" || key.startsWith("bank:")) throw new LedgerServiceError("INVALID_REQUEST");
  const account = await d.repository.findAccount(businessId, key);
  if (!account || !account.isActive) throw new LedgerServiceError("NOT_FOUND");
  return account;
}

/**
 * A balanced entry from a plain-language form: move an amount between two categories, or record a cost or
 * income that never touched the bank. The explanation is kept on the entry. Refuses a locked period.
 */
export async function recordAdjustment(businessId: BusinessId, input: AdjustmentInput, actor: OnboardingActor, deps?: LedgerDeps): Promise<JournalEntry> {
  const d = deps ?? (await runtimeLedgerDeps());
  const actorId = await requireLedgerCapability(businessId, actor, d.tenancy, "edit_finance");
  if (typeof input !== "object" || input === null || !isCalendarDate(input.date) || !Number.isSafeInteger(input.amountPence) || input.amountPence <= 0) throw new LedgerServiceError("INVALID_REQUEST");
  const explanation = requireText(input.explanation, 500);
  const profile = await d.profiles.profileAt(businessId, input.date);
  await d.repository.ensureChart(businessId, profile.legalForm);
  const pence = input.amountPence;
  let lines: JournalLineInput[];
  if (input.kind === "move") {
    const from = await categoryOf(d, businessId, input.fromAccount);
    const to = await categoryOf(d, businessId, input.toAccount);
    if (from.key === to.key || DEBIT_NATURE.has(from.type) !== DEBIT_NATURE.has(to.type)) throw new LedgerServiceError("INVALID_REQUEST");
    const [debit, credit] = DEBIT_NATURE.has(from.type) ? [to.key, from.key] : [from.key, to.key];
    lines = [{ account: debit, debitPence: pence, creditPence: 0 }, { account: credit, debitPence: 0, creditPence: pence }];
  } else if (input.kind === "off_bank") {
    const category = await categoryOf(d, businessId, input.account);
    if (input.direction !== "cost" && input.direction !== "income") throw new LedgerServiceError("INVALID_REQUEST");
    const owner = profile.legalForm === "company" ? CONTROL.directorLoan : input.direction === "cost" ? CONTROL.ownerCapital : CONTROL.ownerDrawings;
    lines = input.direction === "cost"
      ? [{ account: category.key, debitPence: pence, creditPence: 0 }, { account: owner, debitPence: 0, creditPence: pence }]
      : [{ account: owner, debitPence: pence, creditPence: 0 }, { account: category.key, debitPence: 0, creditPence: pence }];
  } else {
    throw new LedgerServiceError("INVALID_REQUEST");
  }
  const sourceId = randomUUID();
  const entries = await d.ledger.post({ businessId, sourceKind: "adjustment", sourceId, date: input.date, narrative: explanation, ...(input.documentId ? { documentId: input.documentId } : {}), lines });
  const entry = entries[entries.length - 1];
  await d.tenancy.appendAuditEvent({ businessId, actorId, type: "ledger_adjustment_recorded", entityId: entry.id, metadata: { kind: input.kind, amountPence: pence } });
  return entry;
}

// ------------------------------------------------------------------ periods (LED-8)

export interface LockInput {
  from: string;
  to: string;
  kind: "month" | "gst_period" | "year";
  reason: string;
}

function lockRange(input: { from: unknown; to: unknown }): { from: string; to: string } {
  if (!isCalendarDate(input?.from) || !isCalendarDate(input?.to) || input.to < input.from) throw new LedgerServiceError("INVALID_REQUEST");
  return { from: input.from, to: input.to };
}

export async function lockPeriod(businessId: BusinessId, input: LockInput, actor: OnboardingActor, deps?: LedgerDeps): Promise<void> {
  const d = deps ?? (await runtimeLedgerDeps());
  const actorId = await requireLedgerCapability(businessId, actor, d.tenancy, "edit_finance");
  const range = lockRange(input);
  if (!["month", "gst_period", "year"].includes(input.kind)) throw new LedgerServiceError("INVALID_REQUEST");
  const reason = requireText(input.reason, 500);
  await d.ledger.lock(businessId, { ...range, kind: input.kind, reason }, actorId);
  await d.tenancy.appendAuditEvent({ businessId, actorId, type: "period_locked", entityId: `${range.from}..${range.to}`, metadata: { ...range, kind: input.kind, reason } });
}

/** Needs the `unlock_period` capability and a reason; the reason is stored with the audit event. */
export async function unlockPeriod(businessId: BusinessId, input: { from: string; to: string; reason: string }, actor: OnboardingActor, deps?: LedgerDeps): Promise<void> {
  const d = deps ?? (await runtimeLedgerDeps());
  const actorId = await requireLedgerCapability(businessId, actor, d.tenancy, "unlock_period");
  const range = lockRange(input);
  const reason = requireText(input.reason, 500);
  await d.ledger.unlock(businessId, range, reason, actorId);
  await d.tenancy.appendAuditEvent({ businessId, actorId, type: "period_unlocked", entityId: `${range.from}..${range.to}`, metadata: { ...range, reason } });
}

// ------------------------------------------------------------------ the raw journal (accountant role)

export interface JournalFilter {
  from?: string;
  to?: string;
  account?: AccountKey;
  sourceKind?: SourceKind;
  sourceId?: string;
}

/** Every entry, reversals included, for a role holding `raw_journal`. */
export async function listJournal(businessId: BusinessId, filter: JournalFilter, actor: OnboardingActor, deps?: LedgerDeps): Promise<JournalEntry[]> {
  const d = deps ?? (await runtimeLedgerDeps());
  await requireLedgerCapability(businessId, actor, d.tenancy, "raw_journal");
  for (const date of [filter.from, filter.to]) if (date !== undefined && !isCalendarDate(date)) throw new LedgerServiceError("INVALID_REQUEST");
  return d.ledger.listEntries(businessId, filter);
}

/** The entries behind one account's figure, for anyone who may read the finances. */
export async function entriesBehind(businessId: BusinessId, filter: Required<Pick<JournalFilter, "account">> & Pick<JournalFilter, "from" | "to">, actor: OnboardingActor, deps?: LedgerDeps): Promise<JournalEntry[]> {
  const d = deps ?? (await runtimeLedgerDeps());
  await requireLedgerCapability(businessId, actor, d.tenancy, "read_finance");
  return d.ledger.listEntries(businessId, filter);
}

