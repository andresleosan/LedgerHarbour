import { randomUUID } from "node:crypto";

import type { MoneyRepository, Movement } from "../accounting/money-repository";
import { MONEY_ERROR_CODES, MoneyError, isTakingsCash } from "../accounting/money-repository";
import { assertPeriodOpen, type LedgerStore } from "../ledger/contract";
import { CONTROL } from "../ledger/standard-chart";
import type { BusinessId } from "../tenancy/types";
import { liveAllocations } from "./allocations";
import { movementsInRange, penceOf, type BankData } from "./context";
import { resolveDefaultBankRepository, type BankRepository } from "./repository";

// The payment of an invoice that is in the books before the invoice: the bank's own line, or what somebody noted by hand. The
// statement import looks the other way round, for the payment an invoice already wrote (statement-import-service.ts).

/** How far apart the day somebody says and the bank's may be, whichever of the two came first. */
export const PAYMENT_MATCH_DAYS = 5;

/** `PURCHASE_SOURCE` of ../purchases/open-items.ts, which this module cannot import without going round in a circle. */
const INVOICE_SOURCE = "purchase_invoice";

export interface PaymentLineQuery {
  /** Money out is negative. */
  pence: number;
  from: string;
  to: string;
  accountId?: string;
  /** Only the ones already filed under a category, whose cost is in the books. */
  filed?: boolean;
  /** Also the ones of less, going the same way: each may be a part of it. */
  parts?: boolean;
}

/** The movements that may be that payment and pay nothing else yet, by date. One an invoice wrote, a side of a transfer, the owner's own money, a loan or a day's takings are none; one that already answered its line of a statement still is. */
export async function paymentLines(data: BankData, businessId: BusinessId, query: PaymentLineQuery): Promise<Movement[]> {
  const fits = (await movementsInRange(data, businessId, query, query.accountId)).filter((movement) =>
    movement.origin !== "invoice" && !isTakingsCash(movement) && movement.transferGroupId === null && (movement.kind ?? "ordinary") === "ordinary"
    && (penceOf(movement) === query.pence || (query.parts === true && Math.sign(penceOf(movement)) === Math.sign(query.pence) && Math.abs(penceOf(movement)) < Math.abs(query.pence))) && (!query.filed || movement.headingId !== null));
  // There may be hundreds of smaller ones: what each pays is asked at once.
  const paying = query.parts ? new Set((await data.bank.listAllocations(businessId)).map((row) => row.movementId)) : null;
  const free: Movement[] = [];
  for (const movement of fits) if (paying ? !paying.has(movement.id) : (await liveAllocations(data.money, businessId, await data.bank.listAllocationsForMovement(businessId, movement.id))).length === 0) free.push(movement);
  return free.sort((left, right) => left.movementDate.localeCompare(right.movementDate) || left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
}

/** The fewest of these movements that add up to `pence`, the first ones before the others; null when none do. */
export function addingUpTo(movements: readonly Movement[], pence: number): Movement[] | null {
  const sums = new Map<number, Movement[]>([[0, []]]);
  for (const movement of movements) for (const [sum, parts] of [...sums]) {
    const next = sum + penceOf(movement);
    if (Math.abs(next) <= Math.abs(pence) && parts.length + 1 < (sums.get(next)?.length ?? Infinity)) sums.set(next, [...parts, movement]);
  }
  return sums.get(pence) ?? null;
}

/**
 * Matches a movement with the invoice it pays, all of it, as confirming it in «Por revisar» does (./allocations.ts). That
 * moves its entry in the books, so its year and its period have to be open. Called inside the invoice's own transaction.
 * The movement itself is not written, so without this allocation, whose id it returns, it is as it was.
 */
export async function matchInvoicePayment(books: BankData & { ledger: LedgerStore }, businessId: BusinessId, invoice: { id: string; contactId?: string | null }, movement: Movement): Promise<string> {
  if ((await books.money.findYear(movement.financialYearId, businessId))?.status !== "open") throw new MoneyError(MONEY_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
  await assertPeriodOpen(books.ledger, businessId, movement.movementDate);
  const { id } = await books.bank.saveAllocation({
    id: randomUUID(), businessId, movementId: movement.id, source: INVOICE_SOURCE, itemId: invoice.id, account: CONTROL.tradeCreditors, contactId: invoice.contactId ?? null,
    amountPence: penceOf(movement), date: movement.movementDate, createdAt: new Date().toISOString(),
  });
  return id;
}

/** The bank rows that go with these money rows when nobody gave them: the runtime's own, or the shared memory ones for a test's own money. */
export async function bankFor(money: MoneyRepository | undefined, bank?: BankRepository): Promise<BankRepository> {
  if (bank) return bank;
  const { getPersistenceContext } = await import("../persistence/repository-factory");
  const context = getPersistenceContext();
  return context.mode === "postgres" || !money || money === context.moneyRepository ? context.bankRepository : resolveDefaultBankRepository();
}
