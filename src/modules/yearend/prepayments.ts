import type { AccountKey } from "../ledger/contract";
import { CONTROL } from "../ledger/standard-chart";
import type { BusinessId, UserId } from "../tenancy/types";
import { scalePence } from "./arithmetic";
import { dayAfter, isIsoDate, monthsInclusive, shiftDays } from "./dates";
import { assertYearOpen, loadYear, type YearEndDeps } from "./deps";
import { YearEndError } from "./types";

/** An invoice line whose cost covers a stated number of months from a stated month. */
export interface CoverageCandidate {
  /** The purchase invoice's ledger source id. */
  sourceId: string;
  account: AccountKey;
  description: string;
  invoiceDate: string;
  netPence: number;
  coverFrom: string;
  coverMonths: number;
}

export interface Apportionment {
  kind: "prepayment" | "accrual";
  key: string;
  sourceId: string;
  account: AccountKey;
  description: string;
  amountPence: number;
}

/** A cost the app suspects is recurring but whose cover the owner has not stated yet. */
export interface CoverageSuggestion {
  sourceId: string;
  account: AccountKey;
  description: string;
  invoiceDate: string;
  netPence: number;
}

const RECURRING = /insur|rent|subscri|licen[cs]e|lease|annual|retainer|maintenance contract/i;

/**
 * YE-2, pure. Months are calendar months, the first one counted whole: a twelve-month cost from 1 October has three months in a
 * December year and nine after it. A prepayment is a cost booked in the year that covers later months; an accrual is a cost
 * invoiced after the year end that covers months inside it.
 */
export function proposeApportionments(candidates: CoverageCandidate[], yearEnd: string): Apportionment[] {
  const proposals: Apportionment[] = [];
  for (const item of candidates) {
    const elapsed = item.coverFrom > yearEnd ? 0 : Math.min(item.coverMonths, monthsInclusive(item.coverFrom, yearEnd));
    const key = `${item.sourceId}:${item.account}`;
    const base = { key, sourceId: item.sourceId, account: item.account, description: item.description };
    if (item.invoiceDate <= yearEnd) {
      const amountPence = scalePence(item.netPence, item.coverMonths - elapsed, item.coverMonths);
      if (amountPence > 0) proposals.push({ ...base, kind: "prepayment", amountPence });
    } else if (elapsed > 0) {
      proposals.push({ ...base, kind: "accrual", amountPence: scalePence(item.netPence, elapsed, item.coverMonths) });
    }
  }
  return proposals;
}

const coverageKey = (sourceId: string, account: AccountKey) => `coverage:${sourceId}:${account}`;

/** The owner states what a cost covers; the proposal follows from it. */
export async function setCoverage(deps: YearEndDeps, businessId: BusinessId, yearId: string, input: { sourceId: string; account: AccountKey; coverFrom: string; coverMonths: number }, actorId: UserId): Promise<void> {
  await loadYear(deps, businessId, yearId);
  if (!isIsoDate(input.coverFrom) || !Number.isInteger(input.coverMonths) || input.coverMonths < 1 || input.coverMonths > 60) throw new YearEndError("INVALID_INPUT", "Enter when the cost starts and how many months it covers.");
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: coverageKey(input.sourceId, input.account), answer: { coverFrom: input.coverFrom, coverMonths: input.coverMonths }, answeredBy: actorId });
}

/** Purchase invoice lines near the year end: those with stated cover are candidates; costs that look recurring are suggestions to ask about. */
export async function listCoverage(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<{ candidates: CoverageCandidate[]; suggestions: CoverageSuggestion[] }> {
  const year = await loadYear(deps, businessId, yearId);
  const entries = await deps.ledger.listEntries(businessId, { from: year.startDate, to: shiftDays(year.endDate, 92), sourceKind: "purchase_invoice" });
  const reversed = new Set(entries.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));
  const chart = new Map((await deps.chart.listAccounts(businessId)).map((account) => [account.key, account]));
  const answers = new Map((await deps.repository.listAnswers(businessId, yearId)).map((answer) => [answer.questionKey, answer.answer as { coverFrom: string; coverMonths: number }]));
  const candidates: CoverageCandidate[] = [];
  const suggestions: CoverageSuggestion[] = [];
  for (const entry of entries) {
    if (entry.reversesEntryId || reversed.has(entry.id)) continue;
    for (const line of entry.lines) {
      if (line.debitPence <= 0 || chart.get(line.account)?.type !== "expense") continue;
      const base = { sourceId: entry.sourceId, account: line.account, description: line.memo ?? entry.narrative, invoiceDate: entry.date, netPence: line.debitPence };
      const stated = answers.get(coverageKey(entry.sourceId, line.account));
      if (stated) candidates.push({ ...base, ...stated });
      else if (RECURRING.test(`${entry.narrative} ${line.memo ?? ""}`)) suggestions.push(base);
    }
  }
  return { candidates, suggestions };
}

export async function proposeYearApportionments(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<{ proposals: Apportionment[]; suggestions: CoverageSuggestion[] }> {
  const year = await loadYear(deps, businessId, yearId);
  const { candidates, suggestions } = await listCoverage(deps, businessId, yearId);
  return { proposals: proposeApportionments(candidates, year.endDate), suggestions };
}

/**
 * Posts one proposal once the owner confirms it: a balance sheet entry on the last day of the year and its reversal on the next
 * day, so the cost lands in the year it belongs to. Confirming twice posts nothing new.
 */
export async function confirmApportionment(deps: YearEndDeps, businessId: BusinessId, yearId: string, key: string, actorId: UserId): Promise<Apportionment> {
  const year = await loadYear(deps, businessId, yearId);
  await assertYearOpen(deps, businessId, year);
  const proposal = (await proposeYearApportionments(deps, businessId, yearId)).proposals.find((item) => item.key === key);
  if (!proposal) throw new YearEndError("NOT_FOUND", "That cost is not proposed for this year.");
  const balanceAccount = proposal.kind === "prepayment" ? CONTROL.prepayments : CONTROL.accruals;
  const sourceKind = proposal.kind;
  const sourceId = `${yearId}:${key}`;
  const narrative = `${proposal.kind === "prepayment" ? "Paid in advance" : "Owed but not invoiced"}: ${proposal.description}`;
  const forward = proposal.kind === "prepayment"
    ? [{ account: balanceAccount, debitPence: proposal.amountPence, creditPence: 0 }, { account: proposal.account, debitPence: 0, creditPence: proposal.amountPence }]
    : [{ account: proposal.account, debitPence: proposal.amountPence, creditPence: 0 }, { account: balanceAccount, debitPence: 0, creditPence: proposal.amountPence }];
  await deps.ledger.post({ businessId, sourceKind, sourceId, date: year.endDate, narrative, lines: forward });
  await deps.ledger.post({
    businessId, sourceKind, sourceId: `${sourceId}:reversal`, date: dayAfter(year.endDate), narrative: `Reversal of: ${narrative}`,
    lines: forward.map((line) => ({ ...line, debitPence: line.creditPence, creditPence: line.debitPence })),
  });
  await deps.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: `confirmed:${key}`, answer: { kind: proposal.kind, amountPence: proposal.amountPence }, answeredBy: actorId });
  return proposal;
}
