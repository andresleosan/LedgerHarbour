import type { BusinessId } from "../tenancy/types";
import type { Account, AccountKey } from "./contract";
import { runtimeLedgerDeps, type LedgerDeps } from "./ledger-deps";

function dayBefore(date: string): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() - 1);
  return moved.toISOString().slice(0, 10);
}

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
 * Internal: it checks no actor, for callers that authorise their own user (reports, filings). Screens and routes use `trialBalance` in ledger-service.
 */
export async function computeTrialBalance(businessId: BusinessId, range: { from?: string; to: string }, deps?: LedgerDeps): Promise<TrialBalance> {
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

