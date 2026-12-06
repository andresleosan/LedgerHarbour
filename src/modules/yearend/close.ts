import { createHash } from "node:crypto";

import { ruleAt, type Rule } from "../rules";
import type { Account } from "../ledger/contract";
import type { BusinessId, UserId } from "../tenancy/types";
import { dayBefore } from "./dates";
import { accountTypes, assertYearOpen, isProfitAndLoss, loadYear, nowIso, type YearEndDeps } from "./deps";
import { runCapitalAllowances, taxBridge, type TaxBridge } from "./tax-bridge";
import { yearEndUnpaid, type YearEndUnpaid } from "./unpaid";
import { YearEndError, type AllowancePool } from "./types";

export interface PositionLine { account: string; name: string; pence: number }
export interface Position {
  /** Asset, liability and equity accounts, debit positive, in the books up to the date. */
  accounts: PositionLine[];
  /** Profit of all the years to the date, as retained profit (a credit is positive). */
  profitToDatePence: number;
}

export interface YearSnapshot {
  version: 1;
  businessId: BusinessId;
  yearId: string;
  from: string;
  to: string;
  approvedAt: string;
  approvedBy: string;
  trialBalance: Array<{ account: string; name: string; debitPence: number; creditPence: number }>;
  profitAndLoss: { incomePence: number; costOfSalesPence: number; expensesPence: number; profitPence: number };
  closingPosition: Position;
  taxBridge: TaxBridge;
  allowancePools: Array<Pick<AllowancePool, "poolKey" | "label" | "broughtForwardPence" | "additionsPence" | "disposalProceedsPence" | "allowanceClaimedPence" | "balancingChargePence" | "carriedForwardPence">>;
  unpaid: YearEndUnpaid;
  rulesUsed: Rule[];
  evidenceDocumentIds: string[];
  closeChecks: Array<{ key: string; status: string; detail: string; note: string | null }>;
}

export interface StoredSnapshot {
  snapshot: YearSnapshot;
  sha256: string;
  /** False after the year is reopened or if the stored figures no longer match their hash. */
  valid: boolean;
  invalidatedAt: string | null;
}

const SNAPSHOT_KEY = "year_snapshot";
const RULES_USED = ["tax.capital_allowance_rate", "tax.car_cost_cap"] as const;

/** JSON with object keys in sorted order, so the same figures always give the same hash. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).filter((key) => record[key] !== undefined).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
export const hashSnapshot = (snapshot: YearSnapshot): string => createHash("sha256").update(canonicalJson(snapshot)).digest("hex");

/** The balance sheet accounts at a date. Next year's opening position is this at the day before it starts. */
export async function positionAt(deps: YearEndDeps, businessId: BusinessId, date: string): Promise<Position> {
  const balances = await deps.ledger.balances(businessId, { to: date });
  const { type, account } = await accountTypes(deps, businessId);
  const accounts: PositionLine[] = [];
  let profit = 0;
  for (const [key, pence] of [...balances].sort(([left], [right]) => left.localeCompare(right))) {
    if (isProfitAndLoss(type(key))) profit -= pence;
    else if (pence !== 0) accounts.push({ account: key, name: account(key)?.name ?? key, pence });
  }
  return { accounts, profitToDatePence: profit };
}

/** Next year's opening position: the closing balance sheet of the year before it. */
export async function openingPositionFor(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<Position> {
  const year = await loadYear(deps, businessId, yearId);
  return positionAt(deps, businessId, dayBefore(year.startDate));
}

async function buildSnapshot(deps: YearEndDeps, businessId: BusinessId, yearId: string, actorId: UserId, checks: YearSnapshot["closeChecks"]): Promise<YearSnapshot> {
  const year = await loadYear(deps, businessId, yearId);
  const range = { from: year.startDate, to: year.endDate };
  const { type, account } = await accountTypes(deps, businessId);
  const cumulative = await deps.ledger.balances(businessId, { to: year.endDate });
  const inYear = await deps.ledger.balances(businessId, range);

  const sum = (kind: Account["type"]) => [...inYear].filter(([key]) => type(key) === kind).reduce((total, [, pence]) => total + pence, 0);
  const incomePence = -sum("income");
  const costOfSalesPence = sum("cost_of_sales");
  const expensesPence = sum("expense");

  const entries = await deps.ledger.listEntries(businessId, range);
  const opening = (await deps.repository.getAnswer(businessId, yearId, "opening_position"))?.answer as { evidenceDocumentId?: string | null } | null | undefined;
  const evidence = new Set(entries.flatMap((entry) => (entry.documentId ? [entry.documentId] : [])));
  if (opening?.evidenceDocumentId) evidence.add(opening.evidenceDocumentId);

  return {
    version: 1,
    businessId,
    yearId,
    from: year.startDate,
    to: year.endDate,
    approvedAt: nowIso(deps),
    approvedBy: actorId,
    trialBalance: [...cumulative].filter(([, pence]) => pence !== 0).sort(([left], [right]) => left.localeCompare(right))
      .map(([key, pence]) => ({ account: key, name: account(key)?.name ?? key, debitPence: Math.max(0, pence), creditPence: Math.max(0, -pence) })),
    profitAndLoss: { incomePence, costOfSalesPence, expensesPence, profitPence: incomePence - costOfSalesPence - expensesPence },
    closingPosition: await positionAt(deps, businessId, year.endDate),
    taxBridge: await taxBridge(deps, businessId, yearId),
    allowancePools: (await deps.repository.listPools(businessId, yearId)).map(({ poolKey, label, broughtForwardPence, additionsPence, disposalProceedsPence, allowanceClaimedPence, balancingChargePence, carriedForwardPence }) => ({ poolKey, label, broughtForwardPence, additionsPence, disposalProceedsPence, allowanceClaimedPence, balancingChargePence, carriedForwardPence })),
    unpaid: await yearEndUnpaid(deps, businessId, yearId),
    rulesUsed: await Promise.all(RULES_USED.map((name) => ruleAt(name, year.endDate))),
    evidenceDocumentIds: [...evidence].sort(),
    closeChecks: checks,
  };
}

/** The stored snapshot of an approved year, with whether it still stands; null before the year is approved. */
export async function yearSnapshot(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<StoredSnapshot | null> {
  await loadYear(deps, businessId, yearId);
  const stored = await deps.repository.getAnswer(businessId, yearId, SNAPSHOT_KEY);
  if (!stored || !stored.sha256) return null;
  const snapshot = stored.answer as YearSnapshot;
  return { snapshot, sha256: stored.sha256, invalidatedAt: stored.invalidatedAt, valid: stored.invalidatedAt === null && hashSnapshot(snapshot) === stored.sha256 };
}

/**
 * YE-8 and YE-9. Every close check must be done or not applicable, or open with the owner's note. Approval works out the
 * year's allowances, freezes the snapshot with its hash and the rule rows used, and locks the year in the ledger.
 * Approving an approved year returns the same snapshot and posts and locks nothing twice.
 */
export async function approveYear(deps: YearEndDeps, businessId: BusinessId, yearId: string, actorId: UserId, input: { notes?: Record<string, string> } = {}): Promise<StoredSnapshot> {
  const year = await loadYear(deps, businessId, yearId);
  const existing = await yearSnapshot(deps, businessId, yearId);
  if (existing?.valid && (await deps.ledger.isLocked(businessId, year.endDate))) return existing;
  await assertYearOpen(deps, businessId, year);

  const results: YearSnapshot["closeChecks"] = [];
  const missing: Array<{ key: string; detail: string }> = [];
  for (const check of await deps.closeChecks()) {
    const result = await check.run(businessId, { from: year.startDate, to: year.endDate });
    const supplied = input.notes?.[check.key]?.trim();
    const stored = (await deps.repository.getAnswer(businessId, yearId, `close_note:${check.key}`))?.note?.trim();
    const note = result.status === "open" ? supplied || stored || null : null;
    if (result.status === "open" && !note) missing.push({ key: check.key, detail: result.detail });
    else if (result.status === "open" && supplied) await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: `close_note:${check.key}`, answer: null, note: supplied, answeredBy: actorId });
    results.push({ key: check.key, status: result.status, detail: result.detail, note });
  }
  if (missing.length > 0) throw new YearEndError("CHECKS_OPEN", "Some year-end questions are still open.", missing);

  await runCapitalAllowances(deps, businessId, yearId);
  const snapshot = await buildSnapshot(deps, businessId, yearId, actorId, results);
  const sha256 = hashSnapshot(snapshot);
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: SNAPSHOT_KEY, answer: snapshot, sha256, answeredBy: actorId, answeredAt: snapshot.approvedAt });
  await deps.ledger.lock(businessId, { from: year.startDate, to: year.endDate, kind: "year", reason: `Year approved (${sha256.slice(0, 12)})` }, actorId);
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "financial_year_approved", entityId: yearId, metadata: { sha256, from: year.startDate, to: year.endDate } });
  return { snapshot, sha256, valid: true, invalidatedAt: null };
}

/** YE-10. Needs a reason. Unlocks the year, marks the snapshot invalid and tells the filing packs built on it. */
export async function reopenYear(deps: YearEndDeps, businessId: BusinessId, yearId: string, reason: string, actorId: UserId): Promise<void> {
  const trimmed = typeof reason === "string" ? reason.trim() : "";
  if (!trimmed || trimmed.length > 500) throw new YearEndError("REASON_REQUIRED", "Say why you are reopening the year.");
  const year = await loadYear(deps, businessId, yearId);
  if (!(await yearSnapshot(deps, businessId, yearId))) throw new YearEndError("YEAR_NOT_APPROVED", "This year has not been approved.");
  await deps.ledger.unlock(businessId, { from: year.startDate, to: year.endDate }, trimmed, actorId);
  await deps.repository.invalidateAnswer(businessId, yearId, SNAPSHOT_KEY, nowIso(deps));
  await deps.invalidatePacks?.(businessId, yearId, trimmed);
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "financial_year_reopened", entityId: yearId, metadata: { reason: trimmed, from: year.startDate, to: year.endDate } });
}
