import type { AccountKey, LedgerStore } from "../ledger/contract";
import { CONTROL } from "../ledger/standard-chart";
import type { ProfileAt } from "../profile/contract";
import { penceRuleAt, rateRuleAt, ruleAt, RuleMissingError } from "../rules";
import type { BusinessId } from "../tenancy/types";

export type SetAsideKey = "gst" | "payroll" | "class2" | "income_tax" | "company_tax";

export interface SetAsidePart {
  key: SetAsideKey;
  pence: number;
}

/** One line under the figure: what was assumed, and the official page it rests on (`null` when no rule is behind it). */
export interface SetAsideAssumption {
  key: string;
  /** `true` for what is left out of the figure. */
  excluded: boolean;
  params: Record<string, string | number>;
  sourceUrl: string | null;
}

export interface SetAside {
  /** Always an estimate: the screen says so beside the figure. */
  totalPence: number;
  parts: SetAsidePart[];
  assumptions: SetAsideAssumption[];
}

export interface SetAsideInput {
  businessId: BusinessId;
  today: string;
  profile: ProfileAt;
  /** Profit so far this year in pence; negative or zero means nothing is owed on it. */
  profitPence: number;
  ledger: Pick<LedgerStore, "balances">;
}

/** A share of an amount of pence, rounded half up, from a rule ratio. */
function shareOf(pence: number, rate: { numerator: number; denominator: number }): number {
  return Math.floor((pence * rate.numerator * 2 + rate.denominator) / (rate.denominator * 2));
}

const percentOf = (rate: { numerator: number; denominator: number }) => `${Math.round((rate.numerator * 1000) / rate.denominator) / 10}`;

/** What the ledger holds as owed on a liability account: credit balances are owed, a debit balance is not. */
const owed = (balances: Map<AccountKey, number>, account: AccountKey) => Math.max(0, -(balances.get(account) ?? 0));

/**
 * REP-7: an estimate of what to keep aside, from the books and the rule register only. It names each part,
 * what it assumes and what it leaves out. It never decides a tax treatment; the authority's own assessment is the authority.
 */
export async function estimateSetAside(input: SetAsideInput): Promise<SetAside> {
  const { today, profile, ledger, businessId } = input;
  const balances = await ledger.balances(businessId, { to: today });
  const parts: SetAsidePart[] = [];
  const assumptions: SetAsideAssumption[] = [];
  const profit = Math.max(0, input.profitPence);

  if (profile.gst.registered) {
    parts.push({ key: "gst", pence: owed(balances, CONTROL.gst) });
    assumptions.push({ key: "gst", excluded: false, params: {}, sourceUrl: (await ruleAt("gst.return_due", today)).sourceUrl });
  }
  if (profile.employer) {
    parts.push({ key: "payroll", pence: owed(balances, CONTROL.itisPayable) + owed(balances, CONTROL.socialSecurityPayable) });
    assumptions.push({ key: "payroll", excluded: false, params: {}, sourceUrl: (await ruleAt("employer.return_due_days", today)).sourceUrl });
  }

  if (profile.legalForm === "sole_trader") {
    const standardRate = await rateRuleAt("contributions.class2_standard_rate", today);
    const upperRate = await rateRuleAt("contributions.class2_upper_rate", today);
    const standardLimit = (await penceRuleAt("contributions.standard_limit_monthly", today)) * 12;
    const upperLimit = (await penceRuleAt("contributions.upper_limit_monthly", today)) * 12;
    const inStandardBand = Math.min(profit, standardLimit);
    const inUpperBand = Math.max(0, Math.min(profit, upperLimit) - standardLimit);
    parts.push({ key: "class2", pence: shareOf(inStandardBand, standardRate) + shareOf(inUpperBand, upperRate) });
    assumptions.push({
      key: "class2",
      excluded: false,
      params: { standard: percentOf(standardRate), upper: percentOf(upperRate) },
      sourceUrl: (await ruleAt("contributions.class2_standard_rate", today)).sourceUrl,
    });
    try {
      const personal = await ruleAt("tax.personal_standard_rate", today);
      const rate = await rateRuleAt("tax.personal_standard_rate", today);
      parts.push({ key: "income_tax", pence: shareOf(profit, rate) });
      assumptions.push({ key: "income_tax", excluded: false, params: { rate: percentOf(rate) }, sourceUrl: personal.sourceUrl });
    } catch (error) {
      if (!(error instanceof RuleMissingError)) throw error;
      assumptions.push({ key: "income_tax_not_included", excluded: true, params: {}, sourceUrl: null });
    }
  } else if (profile.legalForm === "company") {
    const rate = await rateRuleAt("tax.company_standard_rate", today);
    parts.push({ key: "company_tax", pence: shareOf(profit, rate) });
    assumptions.push({ key: "company_tax", excluded: false, params: { rate: percentOf(rate) }, sourceUrl: (await ruleAt("tax.company_standard_rate", today)).sourceUrl });
  }

  assumptions.push({ key: "profit_basis", excluded: false, params: {}, sourceUrl: null });
  assumptions.push({ key: "left_out", excluded: true, params: {}, sourceUrl: null });
  return { totalPence: parts.reduce((total, part) => total + part.pence, 0), parts, assumptions };
}
