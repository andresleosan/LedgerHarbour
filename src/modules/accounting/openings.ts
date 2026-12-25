import type { BusinessId } from "../tenancy/types";
import { formatPence, parsePounds } from "./money";
import type { FinancialYear, MoneyRepository } from "./money-repository";

export type OpeningsReader = Pick<MoneyRepository, "listYears" | "listOpenings" | "listMovements">;

/**
 * The year whose opening balance is the account's own: the first one it has an opening or a movement in, or null while it has
 * neither. Every later year begins with what the one before it closed with.
 */
export async function openingYearOf(money: OpeningsReader, businessId: BusinessId, accountId: string): Promise<FinancialYear | null> {
  for (const year of await money.listYears(businessId)) {
    if (parsePounds((await money.listOpenings(businessId, year.id)).get(accountId) ?? "0.00") !== 0) return year;
    if ((await money.listMovements(businessId, year.id, accountId)).length > 0) return year;
  }
  return null;
}

/** What each account held when the year began: what was said for the year it starts in, and the balance carried from then on. */
export async function openingsOf(money: OpeningsReader, businessId: BusinessId, year: FinancialYear): Promise<Map<string, string>> {
  const said = await money.listOpenings(businessId, year.id);
  const before = (await money.listYears(businessId)).filter((other) => other.endDate < year.startDate).at(-1);
  if (!before) return said;
  const carried = new Map([...await openingsOf(money, businessId, before)].map(([accountId, amount]) => [accountId, parsePounds(amount)]));
  for (const movement of await money.listMovements(businessId, before.id)) carried.set(movement.moneyAccountId, (carried.get(movement.moneyAccountId) ?? 0) + parsePounds(movement.amount));
  for (const [accountId, amount] of said) if (parsePounds(amount) !== 0) carried.set(accountId, parsePounds(amount));
  return new Map([...carried].map(([accountId, pence]) => [accountId, formatPence(pence)]));
}
