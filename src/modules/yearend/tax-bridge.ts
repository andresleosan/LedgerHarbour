import type { BusinessId } from "../tenancy/types";
import { computeYearAllowances, saveYearAllowances, type YearAllowances } from "./allowance-service";
import { accountTypes, isProfitAndLoss, loadYear, type YearEndDeps } from "./deps";
import { GUIDANCE } from "./types";

export interface BridgeAddBack {
  label: string;
  pence: number;
  guidanceUrl: string;
}

export interface BridgeQuestion {
  key: string;
  label: string;
  amountPence: number;
  guidanceUrl: string;
  answered: boolean;
}

export interface TaxBridge {
  accountingProfitPence: number;
  addBacks: BridgeAddBack[];
  capitalAllowancesPence: number;
  /** The losses used against this year's profit. */
  lossesBroughtForwardPence: number;
  taxableProfitPence: number;
  /** Losses the owner has available, whether or not this year used them. */
  lossesAvailablePence: number;
  /** Things the app will not decide: they wait for the owner's answer. */
  questions: BridgeQuestion[];
}

/** Entertaining is allowable only when its sole purpose is to retain or acquire business, so it is asked about, never assumed. */
export const ENTERTAINING_ACCOUNTS: readonly string[] = ["expense.entertaining"];

const FORM = GUIDANCE.selfEmploymentForm;

interface BeforeAllowances {
  accountingProfitPence: number;
  addBacks: BridgeAddBack[];
  questions: BridgeQuestion[];
}

async function beforeAllowances(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<BeforeAllowances> {
  const year = await loadYear(deps, businessId, yearId);
  const balances = await deps.ledger.balances(businessId, { from: year.startDate, to: year.endDate });
  const { type, account } = await accountTypes(deps, businessId);
  const answers = new Map((await deps.repository.listAnswers(businessId, yearId)).map((answer) => [answer.questionKey, answer.answer as Record<string, unknown> | null]));

  let accountingProfitPence = 0;
  const addBacks: BridgeAddBack[] = [];
  const questions: BridgeQuestion[] = [];
  for (const [key, balance] of [...balances].sort(([left], [right]) => left.localeCompare(right))) {
    if (!isProfitAndLoss(type(key))) continue;
    accountingProfitPence -= balance;
    if (balance === 0) continue;
    const entry = account(key);
    const name = entry?.name ?? key;
    if (ENTERTAINING_ACCOUNTS.includes(key)) {
      const answer = answers.get("entertaining");
      const answered = answer !== undefined && answer !== null && typeof answer.allowable === "boolean";
      questions.push({ key: "entertaining", label: `Was ${name.toLowerCase()} solely to retain or win business?`, amountPence: balance, guidanceUrl: FORM, answered });
      if (answered && answer!.allowable === false) addBacks.push({ label: `Not allowable: ${name}`, pence: balance, guidanceUrl: FORM });
      continue;
    }
    if (entry?.taxTreatment === "not_allowable") addBacks.push({ label: `Not allowable: ${name}`, pence: balance, guidanceUrl: FORM });
    else if (entry?.taxTreatment === "part_private") addBacks.push({ label: `Private share of ${name}`, pence: balance, guidanceUrl: FORM });
    else if (entry?.taxTreatment === "capital") addBacks.push({ label: `Capital cost in expenses: ${name}`, pence: balance, guidanceUrl: GUIDANCE.capitalAllowances });
  }
  return { accountingProfitPence, addBacks, questions };
}

/** YE-7. Accounting profit to taxable profit, each line with the guidance it follows. */
export async function taxBridge(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<TaxBridge> {
  const before = await beforeAllowances(deps, businessId, yearId);
  const profitBeforeAllowances = before.accountingProfitPence + before.addBacks.reduce((sum, line) => sum + line.pence, 0);
  const allowances = await computeYearAllowances(deps, businessId, yearId, profitBeforeAllowances);
  const addBacks = [...before.addBacks];
  if (allowances.totalBalancingChargePence > 0) addBacks.push({ label: "Balancing charge on assets sold", pence: allowances.totalBalancingChargePence, guidanceUrl: GUIDANCE.capitalAllowances });

  const beforeLosses = before.accountingProfitPence + addBacks.reduce((sum, line) => sum + line.pence, 0) - allowances.totalClaimedPence;
  const losses = (await deps.repository.getAnswer(businessId, yearId, "losses_brought_forward"))?.answer as { pence?: number } | null | undefined;
  const lossesAvailablePence = Math.max(0, losses?.pence ?? 0);
  const lossesUsed = Math.min(lossesAvailablePence, Math.max(0, beforeLosses));
  return {
    accountingProfitPence: before.accountingProfitPence,
    addBacks,
    capitalAllowancesPence: allowances.totalClaimedPence,
    lossesBroughtForwardPence: lossesUsed,
    taxableProfitPence: beforeLosses - lossesUsed,
    lossesAvailablePence,
    questions: before.questions,
  };
}

/** Works out the year's pools against its profit and saves them; next year's brought-forward is this year's carried-forward. */
export async function runCapitalAllowances(deps: YearEndDeps, businessId: BusinessId, yearId: string): Promise<YearAllowances> {
  const before = await beforeAllowances(deps, businessId, yearId);
  const profitBeforeAllowances = before.accountingProfitPence + before.addBacks.reduce((sum, line) => sum + line.pence, 0);
  const allowances = await computeYearAllowances(deps, businessId, yearId, profitBeforeAllowances);
  await saveYearAllowances(deps, businessId, yearId, allowances);
  return allowances;
}
