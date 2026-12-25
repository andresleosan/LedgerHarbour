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
  /** What is listed of the control account: supplier invoices, or sales, less their credit notes, which are on the other side. Pay, taxes, loans and takings have accounts of their own. */
  listedPence: number;
  /** What the books hold on the control account on the date. */
  ledgerPence: number;
  /** False when the books and the list differ for that account. */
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
 * YE-1. What was unpaid on `asOf`, from the open item sources. An item shows what was left on that day, with whatever has
 * been paid since: an invoice paid in January was owed on 31 December, all of it or the part paid then.
 * The invoices of each side are tied to their control account of the books.
 */
export async function unpaidAt(deps: YearEndDeps, businessId: BusinessId, asOf: string): Promise<YearEndUnpaid> {
  const creditors: UnpaidItem[] = [];
  const debtors: UnpaidItem[] = [];
  for (const source of await deps.openItemSources()) {
    for (const item of await (source.listAt?.(businessId, asOf) ?? source.list(businessId))) {
      if (item.date > asOf) continue;
      const later = source.listAt ? 0 : (await allocationsFor(deps, businessId, item.source, item.id)).filter((allocation) => allocation.date > asOf).reduce((sum, allocation) => sum + Math.abs(allocation.amountPence), 0);
      const outstanding = Math.abs(item.outstandingPence) + later;
      if (outstanding === 0) continue;
      const entry: UnpaidItem = { source: item.source, id: item.id, account: item.account, contactName: item.contactName, reference: item.reference, date: item.date, owedPence: outstanding };
      (item.outstandingPence < 0 || (item.outstandingPence === 0 && item.account === CONTROL.tradeCreditors) ? creditors : debtors).push(entry);
    }
  }
  const balances = await deps.ledger.balances(businessId, { to: asOf });
  const sum = (items: UnpaidItem[]) => items.reduce((total, item) => total + item.owedPence, 0);
  const side = (items: UnpaidItem[], other: UnpaidItem[], account: AccountKey, ledgerPence: number): UnpaidSide => {
    const ofAccount = (item: UnpaidItem) => item.account === account;
    const listedPence = sum(items.filter(ofAccount)) - sum(other.filter(ofAccount));
    return { items: items.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)), totalPence: sum(items), listedPence, ledgerPence, ties: listedPence === ledgerPence };
  };
  return {
    asOf,
    creditors: side(creditors, debtors, CONTROL.tradeCreditors, 0 - (balances.get(CONTROL.tradeCreditors) ?? 0)),
    debtors: side(debtors, creditors, CONTROL.tradeDebtors, balances.get(CONTROL.tradeDebtors) ?? 0),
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
