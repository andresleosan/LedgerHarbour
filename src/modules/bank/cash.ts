import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { MONEY_ERROR_CODES, MoneyError } from "../accounting/money-repository";
import { parsePounds } from "../accounting/money";
import { openingsOf } from "../accounting/openings";
import { BANK_ERROR_CODES, BankError, appendAudit, authorizeBank, guarded, isIsoDate, penceOf, type BankData, type BankDependencies } from "./context";

export interface CashCount {
  accountId: string;
  date: string;
  countedPence: number;
  /** What the books say the till holds at the end of that day. */
  bookPence: number;
  /** Counted less book: negative when the till holds less than the books say. */
  differencePence: number;
}

/** Opening balance of the year the date falls in plus that year's movements up to and including the date. */
export async function accountBalanceAt(data: Pick<BankData, "money">, businessId: BusinessId, accountId: string, date: string): Promise<number | null> {
  const year = (await data.money.listYears(businessId)).find((candidate) => candidate.startDate <= date && date <= candidate.endDate);
  if (!year) return null;
  const opening = (await openingsOf(data.money, businessId, year)).get(accountId);
  const movements = (await data.money.listMovements(businessId, year.id, accountId)).filter((movement) => movement.movementDate <= date);
  return (opening === undefined ? 0 : parsePounds(opening)) + movements.reduce((sum, movement) => sum + penceOf(movement), 0);
}

/** The owner counts the till on a date; the app shows the difference from the books (BNK-6) and keeps the count in the audit trail. */
export async function countCash(businessId: BusinessId, accountId: string, count: { date: string; countedPence: number }, actor: OnboardingActor, dependencies: BankDependencies = {}): Promise<CashCount> {
  const context = await authorizeBank(businessId, actor, dependencies, "edit_finance");
  return guarded(async () => {
    const account = typeof accountId === "string" ? await context.money.findAccount(accountId, context.businessId) : null;
    if (!account) throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_FOUND);
    if (account.kind !== "cash") throw new BankError(BANK_ERROR_CODES.ACCOUNT_NOT_CASH);
    if (!isIsoDate(count?.date) || !Number.isSafeInteger(count.countedPence) || count.countedPence < 0) throw new BankError(BANK_ERROR_CODES.INVALID_COUNT);
    const bookPence = await accountBalanceAt(context, context.businessId, account.id, count.date);
    if (bookPence === null) throw new MoneyError(MONEY_ERROR_CODES.MOVEMENT_OUTSIDE_OPEN_YEAR);
    const result: CashCount = { accountId: account.id, date: count.date, countedPence: count.countedPence, bookPence, differencePence: count.countedPence - bookPence };
    await appendAudit(context, { type: "cash_counted", entityId: account.id, metadata: { date: result.date, countedPence: result.countedPence, bookPence, differencePence: result.differencePence } });
    return result;
  });
}
