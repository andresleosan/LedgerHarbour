import type { AccountKey } from "../ledger/contract";
import type { BusinessId, UserId } from "../tenancy/types";
import { percentToBasisPoints, scalePence } from "./arithmetic";
import { assertYearOpen, loadYear, type YearEndDeps } from "./deps";
import { YearEndError } from "./types";

/** The business share of vehicle costs from mileage, as a percent with two decimals. */
export function businessShareFromMileage(businessMiles: number, totalMiles: number): number {
  if (!Number.isFinite(businessMiles) || !Number.isFinite(totalMiles) || businessMiles < 0 || totalMiles <= 0 || businessMiles > totalMiles) {
    throw new YearEndError("INVALID_INPUT", "Business miles must be between zero and the total miles.");
  }
  return Math.round((businessMiles * 10_000) / totalMiles) / 100;
}

export interface PrivateUseResult {
  grossPence: number;
  businessPence: number;
  privatePence: number;
}

/**
 * YE-6. The owner states a business share once a year. That share of everything coded to `fromAccount` (a part-private account such as
 * home costs) moves to `toAccount` (the allowable category); the rest stays on `fromAccount`, where the tax bridge adds it back.
 * Run again after more costs arrive, it recomputes from the whole of the account.
 */
export async function applyPrivateUse(
  deps: YearEndDeps,
  businessId: BusinessId,
  yearId: string,
  input: { fromAccount: AccountKey; toAccount: AccountKey; businessSharePercent: number },
  actorId: UserId,
): Promise<PrivateUseResult> {
  const { fromAccount, toAccount, businessSharePercent } = input;
  if (typeof businessSharePercent !== "number" || !(businessSharePercent >= 0 && businessSharePercent <= 100)) throw new YearEndError("INVALID_INPUT", "The business share is a percent from 0 to 100.");
  const year = await loadYear(deps, businessId, yearId);
  await assertYearOpen(deps, businessId, year);
  const profile = await deps.profile.profileAt(businessId, year.endDate);
  if (profile.legalForm === "company") throw new YearEndError("INVALID_INPUT", "Private use applies to sole traders and partners.");
  const known = new Set((await deps.chart.listAccounts(businessId)).map((account) => account.key));
  if (!known.has(fromAccount) || !known.has(toAccount) || fromAccount === toAccount) throw new YearEndError("INVALID_INPUT", "Choose two different accounts from your list.");

  const sourceId = `${yearId}:${fromAccount}`;
  const range = { from: year.startDate, to: year.endDate };
  const balance = (await deps.ledger.balances(businessId, range)).get(fromAccount) ?? 0;
  const moved = (await deps.ledger.listEntries(businessId, { ...range, sourceKind: "private_use", sourceId }))
    .flatMap((entry) => entry.lines)
    .filter((line) => line.account === fromAccount)
    .reduce((sum, line) => sum + line.creditPence - line.debitPence, 0);
  const grossPence = Math.max(0, balance + moved);
  const businessPence = scalePence(grossPence, percentToBasisPoints(businessSharePercent), 10_000);

  if (businessPence > 0) {
    await deps.ledger.post({
      businessId, sourceKind: "private_use", sourceId, date: year.endDate, narrative: `Business share of ${fromAccount}`,
      lines: [
        { account: toAccount, debitPence: businessPence, creditPence: 0 },
        { account: fromAccount, debitPence: 0, creditPence: businessPence },
      ],
    });
  } else {
    await deps.ledger.voidSource(businessId, "private_use", sourceId, year.endDate);
  }
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: `private_use:${fromAccount}`, answer: { toAccount, businessSharePercent, businessPence }, answeredBy: actorId });
  return { grossPence, businessPence, privatePence: grossPence - businessPence };
}
