import { penceRuleAt, rateRuleAt } from "../rules";

export type PayWarningCode = "no_rate_notice" | "rate_notice_old" | "below_minimum_wage" | "below_minimum_earnings" | "director_class_2";

export interface PayWarning {
  code: PayWarningCode;
}

export interface Ratio {
  numerator: number;
  denominator: number;
}

/** What the calculation needs to know about one employee on one run. */
export interface CalcEmployee {
  payBasis: "salary" | "hourly";
  /** Hourly rate in pence, for the minimum wage check. */
  hourlyRatePence: number | null;
  /** The notified ITIS rate; null when the employee has no rate notice. */
  itisRate: Ratio | null;
  itisNoticeDate: string | null;
  isDirector: boolean;
  /** Percent with up to two decimals, as hundredths: 50.00 is 5000. */
  shareholdingHundredths: number;
}

export interface CalcInput {
  employee: CalcEmployee;
  /** The run date: it decides every rate and limit. */
  runDate: string;
  grossPence: number;
  /** Earnings already paid to this employee in the same month by earlier runs (weekly pay). */
  priorGrossPence?: number;
}

export interface CalcResult {
  grossPence: number;
  itisPence: number;
  primaryPence: number;
  secondaryPence: number;
  netPence: number;
  /** The ITIS rate applied: the notified one or the default. */
  itisRate: Ratio;
  /** The earnings the contributions were worked out on. */
  socialSecurityPayPence: number;
  /** "class_1", or "class_2" for an owner-director whose Class 1 is not calculated. */
  contributionClass: "class_1" | "class_2";
  warnings: PayWarning[];
}

/** Integer share of an amount, rounded to the nearest penny (halves up). */
export function shareOf(amountPence: number, ratio: Ratio): number {
  return Math.floor((amountPence * ratio.numerator * 2 + ratio.denominator) / (ratio.denominator * 2));
}

/** A rate held as a `numeric(7,4)` fraction text such as "0.2200", as a ratio over 10000. */
export function ratioFromFraction(fraction: string): Ratio {
  const match = /^(\d)(?:\.(\d{1,4}))?$/.exec(fraction.trim());
  if (!match) throw new RangeError("ITIS rate must be a fraction between 0 and 1.");
  return { numerator: Number(match[1]) * 10000 + Number((match[2] ?? "").padEnd(4, "0")), denominator: 10000 };
}

/** A ratio as the `numeric(7,4)` fraction text the books store, such as "0.2200". */
export function fractionFromRatio(ratio: Ratio): string {
  const basis = Math.round((ratio.numerator * 10000) / ratio.denominator);
  return `${Math.floor(basis / 10000)}.${String(basis % 10000).padStart(4, "0")}`;
}

/** The monthly-paid earnings the contribution tables page enters into its calculator: no pence. */
function wholePounds(pence: number): number {
  return pence - (pence % 100);
}

interface MonthlyAmounts {
  itis: number;
  primary: number;
  secondary: number;
  socialSecurityPay: number;
}

async function monthlyAmounts(input: CalcInput, grossPence: number, classOne: boolean, itisRate: Ratio): Promise<MonthlyAmounts> {
  const itis = shareOf(grossPence, itisRate);
  if (!classOne) return { itis, primary: 0, secondary: 0, socialSecurityPay: 0 };
  const date = input.runDate;
  const [primaryRate, secondaryRate, upperRate, standardLimit, upperLimit, minimum] = await Promise.all([
    rateRuleAt("contributions.class1_primary_rate", date),
    rateRuleAt("contributions.class1_secondary_rate", date),
    rateRuleAt("contributions.upper_band_rate", date),
    penceRuleAt("contributions.standard_limit_monthly", date),
    penceRuleAt("contributions.upper_limit_monthly", date),
    penceRuleAt("contributions.minimum_earnings_monthly", date),
  ]);
  const earnings = wholePounds(grossPence);
  if (earnings < minimum) return { itis, primary: 0, secondary: 0, socialSecurityPay: earnings };
  const standardBand = Math.min(earnings, standardLimit);
  const upperBand = Math.max(0, Math.min(earnings, upperLimit) - standardLimit);
  return {
    itis,
    primary: shareOf(standardBand, primaryRate),
    secondary: shareOf(standardBand, secondaryRate) + shareOf(upperBand, upperRate),
    socialSecurityPay: earnings,
  };
}

export async function calculatePay(input: CalcInput): Promise<CalcResult> {
  const { employee, runDate } = input;
  const warnings: PayWarning[] = [];
  const defaultRate = await rateRuleAt("employer.default_itis_rate", runDate);
  const itisRate = employee.itisRate ?? defaultRate;
  if (!employee.itisRate) warnings.push({ code: "no_rate_notice" });
  else if (employee.itisNoticeDate && employee.itisNoticeDate.slice(0, 4) < runDate.slice(0, 4)) warnings.push({ code: "rate_notice_old" });

  if (employee.payBasis === "hourly" && employee.hourlyRatePence !== null) {
    if (employee.hourlyRatePence < (await penceRuleAt("employer.minimum_wage_hourly", runDate))) warnings.push({ code: "below_minimum_wage" });
  }

  // The control line for an owner-director (50% in the register): Class 1 is not calculated at or above it.
  const control = await rateRuleAt("contributions.director_control_share", runDate);
  const director = employee.isDirector && employee.shareholdingHundredths * control.denominator >= control.numerator * 10_000;
  if (director) warnings.push({ code: "director_class_2" });

  const prior = input.priorGrossPence ?? 0;
  const now = await monthlyAmounts(input, prior + input.grossPence, !director, itisRate);
  const before = prior > 0 ? await monthlyAmounts(input, prior, !director, itisRate) : { itis: 0, primary: 0, secondary: 0, socialSecurityPay: 0 };
  const itisPence = now.itis - before.itis;
  const primaryPence = now.primary - before.primary;
  const secondaryPence = now.secondary - before.secondary;
  if (!director && now.socialSecurityPay > 0 && now.primary === 0 && now.secondary === 0) warnings.push({ code: "below_minimum_earnings" });

  return {
    grossPence: input.grossPence,
    itisPence,
    primaryPence,
    secondaryPence,
    netPence: input.grossPence - itisPence - primaryPence,
    itisRate,
    socialSecurityPayPence: now.socialSecurityPay - before.socialSecurityPay,
    contributionClass: director ? "class_2" : "class_1",
    warnings,
  };
}
