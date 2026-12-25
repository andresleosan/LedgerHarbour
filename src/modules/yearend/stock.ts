import type { FinancialYear } from "../accounting/money-repository";
import type { PostingInput } from "../ledger/contract";
import { CONTROL, SYSTEM } from "../ledger/standard-chart";
import type { BusinessId, UserId } from "../tenancy/types";
import { dayBefore } from "./dates";
import { assertYearOpen, loadYear, type YearEndDeps } from "./deps";
import { YearEndError } from "./types";

export interface StockPosition {
  openingPence: number;
  purchasesPence: number;
  closingPence: number;
  costOfGoodsSoldPence: number;
}

function requirePence(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new YearEndError("INVALID_INPUT", "Enter an amount of zero or more.");
  return value;
}

/** Posts the entry, or takes a previous one back when there is nothing to post. */
async function postOrVoid(deps: YearEndDeps, input: Omit<PostingInput, "lines"> & { lines: PostingInput["lines"] | null }): Promise<void> {
  if (input.lines) await deps.ledger.post({ ...input, lines: input.lines });
  else await deps.ledger.voidSource(input.businessId, input.sourceKind, input.sourceId, input.date);
}

/** Opening stock is whatever stock the books held the day before the year began. */
async function postOpeningStock(deps: YearEndDeps, businessId: BusinessId, year: FinancialYear): Promise<number> {
  const openingPence = (await deps.ledger.balances(businessId, { to: dayBefore(year.startDate) })).get(CONTROL.stock) ?? 0;
  await postOrVoid(deps, {
    businessId, sourceKind: "stock", sourceId: `${year.id}:opening`, date: year.startDate, narrative: "Opening stock",
    lines: openingPence > 0 ? [
      { account: SYSTEM.openingStock, debitPence: openingPence, creditPence: 0 },
      { account: CONTROL.stock, debitPence: 0, creditPence: openingPence },
    ] : null,
  });
  return openingPence;
}

/**
 * YE-3. The year-end count at cost becomes next year's opening stock. Opening stock is whatever stock the books held the day
 * before the year began (last year's count, or the opening position), so cost of goods sold follows from the ledger. A count put right after the next
 * year was counted opens that year again with the new figure.
 */
export async function enterClosingStock(deps: YearEndDeps, businessId: BusinessId, yearId: string, closingPence: number, actorId: UserId): Promise<StockPosition> {
  requirePence(closingPence);
  const year = await loadYear(deps, businessId, yearId);
  await assertYearOpen(deps, businessId, year);
  const next = (await deps.money.listYears(businessId)).filter((item) => item.startDate > year.endDate).sort((left, right) => left.startDate.localeCompare(right.startDate))[0];
  const answered = next ? await deps.repository.getAnswer(businessId, next.id, "stock") : null;
  const nextCount = answered?.invalidatedAt === null ? answered : null;
  // Before anything is written: a next year already approved would keep the old opening stock.
  if (next && nextCount) await assertYearOpen(deps, businessId, next);

  const openingPence = await postOpeningStock(deps, businessId, year);
  await postOrVoid(deps, {
    businessId, sourceKind: "stock", sourceId: `${yearId}:closing`, date: year.endDate, narrative: "Closing stock count",
    lines: closingPence > 0 ? [
      { account: CONTROL.stock, debitPence: closingPence, creditPence: 0 },
      { account: SYSTEM.closingStock, debitPence: 0, creditPence: closingPence },
    ] : null,
  });
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: "stock", answer: { closingPence, openingPence }, answeredBy: actorId });
  if (next && nextCount) {
    const reopened = await postOpeningStock(deps, businessId, next);
    await deps.repository.saveAnswer({ businessId, financialYearId: next.id, questionKey: "stock", answer: { ...(nextCount.answer as { closingPence: number }), openingPence: reopened }, note: nextCount.note, sha256: nextCount.sha256, answeredBy: nextCount.answeredBy });
  }
  return stockPosition(deps, businessId, yearId);
}

export async function stockPosition(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<StockPosition> {
  const year = await loadYear(deps, businessId, yearId);
  const balances = await deps.ledger.balances(businessId, { from: year.startDate, to: year.endDate });
  const openingPence = balances.get(SYSTEM.openingStock) ?? 0;
  const purchasesPence = balances.get(SYSTEM.purchases) ?? 0;
  const closingPence = -(balances.get(SYSTEM.closingStock) ?? 0);
  return { openingPence, purchasesPence, closingPence, costOfGoodsSoldPence: openingPence + purchasesPence - closingPence };
}

/** YE-3: goods taken for own use are income at market value, and a drawing. Sole traders only. */
export async function recordOwnUseOfGoods(deps: YearEndDeps, businessId: BusinessId, yearId: string, marketValuePence: number, actorId: UserId): Promise<void> {
  requirePence(marketValuePence);
  const year = await loadYear(deps, businessId, yearId);
  await assertYearOpen(deps, businessId, year);
  const profile = await deps.profile.profileAt(businessId, year.endDate);
  if (profile.legalForm === "company") throw new YearEndError("INVALID_INPUT", "Goods taken for own use apply to sole traders and partners.");
  await postOrVoid(deps, {
    businessId, sourceKind: "private_use", sourceId: `${yearId}:own_use_goods`, date: year.endDate, narrative: "Goods taken for own use at market value",
    lines: marketValuePence > 0 ? [
      { account: CONTROL.ownerDrawings, debitPence: marketValuePence, creditPence: 0 },
      { account: SYSTEM.ownUseGoods, debitPence: 0, creditPence: marketValuePence },
    ] : null,
  });
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: "own_use_goods", answer: { marketValuePence }, answeredBy: actorId });
}
