import type { AccountKey } from "../ledger/contract";
import { CONTROL } from "../ledger/standard-chart";
import type { Allocation } from "../registry/contract";
import { NotBuiltYet } from "../shared/not-built-yet";
import type { BusinessId, UserId } from "../tenancy/types";
import { loadYear, type YearEndDeps } from "./deps";

export interface UnpaidItem {
  source: string;
  id: string;
  account: AccountKey;
  contactName: string | null;
  reference: string | null;
  date: string;
  /** What was still owed on the date, always positive. */
  owedPence: number;
}

export interface UnpaidSide {
  items: UnpaidItem[];
  totalPence: number;
  /** What the books hold on the control account on the date. */
  ledgerPence: number;
  /** False when the books and the list differ, for example an invoice settled after the year end that the source no longer lists. */
  ties: boolean;
}

export interface YearEndUnpaid {
  asOf: string;
  /** Supplier invoices unpaid: money the business owes. */
  creditors: UnpaidSide;
  /** Sales invoices unpaid: money owed to the business. */
  debtors: UnpaidSide;
}

async function allocationsFor(deps: YearEndDeps, businessId: BusinessId, source: string, itemId: string): Promise<Allocation[]> {
  try {
    return await deps.allocations.forItem(businessId, source, itemId);
  } catch (error) {
    if (error instanceof NotBuiltYet) return [];
    throw error;
  }
}

/**
 * YE-1. What was unpaid on `asOf`, from the open item sources. An item shows what was left on that day: payments allocated
 * after it are added back, so an invoice paid in two parts, one after the year end, still shows its unpaid part.
 * Each side is tied to the control account of the books.
 */
export async function unpaidAt(deps: YearEndDeps, businessId: BusinessId, asOf: string): Promise<YearEndUnpaid> {
  const creditors: UnpaidItem[] = [];
  const debtors: UnpaidItem[] = [];
  for (const source of await deps.openItemSources()) {
    for (const item of await source.list(businessId)) {
      if (item.date > asOf) continue;
      const later = (await allocationsFor(deps, businessId, item.source, item.id)).filter((allocation) => allocation.date > asOf).reduce((sum, allocation) => sum + Math.abs(allocation.amountPence), 0);
      const outstanding = Math.abs(item.outstandingPence) + later;
      if (outstanding === 0) continue;
      const entry: UnpaidItem = { source: item.source, id: item.id, account: item.account, contactName: item.contactName, reference: item.reference, date: item.date, owedPence: outstanding };
      (item.outstandingPence < 0 || (item.outstandingPence === 0 && item.account === CONTROL.tradeCreditors) ? creditors : debtors).push(entry);
    }
  }
  const balances = await deps.ledger.balances(businessId, { to: asOf });
  const side = (items: UnpaidItem[], ledgerPence: number): UnpaidSide => {
    const totalPence = items.reduce((sum, item) => sum + item.owedPence, 0);
    return { items: items.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)), totalPence, ledgerPence, ties: totalPence === ledgerPence };
  };
  return {
    asOf,
    creditors: side(creditors, 0 - (balances.get(CONTROL.tradeCreditors) ?? 0)),
    debtors: side(debtors, balances.get(CONTROL.tradeDebtors) ?? 0),
  };
}

export async function yearEndUnpaid(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<YearEndUnpaid> {
  return unpaidAt(deps, businessId, (await loadYear(deps, businessId, yearId)).endDate);
}

/** The owner confirms the two lists as they stand; the answer keeps the totals so a later change reopens the check. */
export async function confirmUnpaidLists(deps: YearEndDeps, businessId: BusinessId, yearId: string, actorId: UserId, note?: string): Promise<YearEndUnpaid> {
  const unpaid = await yearEndUnpaid(deps, businessId, yearId);
  await deps.repository.saveAnswer({
    businessId, financialYearId: yearId, questionKey: "unpaid_confirmed", note: note ?? null, answeredBy: actorId,
    answer: { creditorsPence: unpaid.creditors.totalPence, debtorsPence: unpaid.debtors.totalPence },
  });
  return unpaid;
}
