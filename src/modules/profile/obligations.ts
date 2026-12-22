import { penceRuleAt, RuleMissingError, ruleAt } from "../rules";
import { isTrue, type Answers } from "./answers";
import type { ProfileAt } from "./contract";
import { addDays, addMonthsClamped, endOfMonth, iso, lastDayOfMonth, monthDayIn, parts } from "./dates";
import type { ObligationFrequency, PeriodSpec } from "./repository";

/** Where each kind is filed. Names are keys of the `profile.authority` messages. */
export const OBLIGATION_KINDS = {
  personal_return: { frequency: "annual", authority: "revenue_jersey" },
  personal_tax_payment: { frequency: "annual", authority: "revenue_jersey" },
  class2_contribution: { frequency: "monthly", authority: "social_security" },
  manpower_return: { frequency: "annual", authority: "revenue_jersey" },
  gst_return: { frequency: "quarterly", authority: "revenue_jersey" },
  gst_interim_payment: { frequency: "annual", authority: "revenue_jersey" },
  accounts_approval: { frequency: "annual", authority: "company_records" },
  corporate_return: { frequency: "annual", authority: "revenue_jersey" },
  annual_confirmation: { frequency: "annual", authority: "jfsc_registry" },
  employer_return: { frequency: "monthly", authority: "revenue_jersey" },
  benefits_in_kind: { frequency: "annual", authority: "revenue_jersey" },
  business_name_renewal: { frequency: "one_off", authority: "jfsc_registry" },
  business_licence_renewal: { frequency: "one_off", authority: "licensing" },
} as const satisfies Record<string, { frequency: ObligationFrequency; authority: string }>;
export type ObligationKind = keyof typeof OBLIGATION_KINDS;

export function isObligationKind(kind: string): kind is ObligationKind {
  return kind in OBLIGATION_KINDS;
}

export interface GeneratorContext {
  /** The profile in force at a date, as the reader gives it. */
  profileAt(date: string): Promise<ProfileAt>;
  answersAt(date: string): Answers;
  yearEnd: { month: number; day: number };
}

function format(rule: string, text: string): never {
  throw new RangeError(`Rule ${rule} has an unreadable value: ${text}`);
}

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

/** Payment dates of a self-employed year of assessment: "11-30 in the year; 05-31 after; balance 11-30 after". */
export async function selfEmployedPaymentDates(yearOfAssessment: number, ruleDate: string): Promise<{ first: string; second: string; balance: string }> {
  const text = (await ruleAt("tax.self_employed_payment_dates", ruleDate)).value;
  const match = /^(\d{2}-\d{2}) in the year; (\d{2}-\d{2}) after; balance (\d{2}-\d{2}) after$/.exec(text);
  if (!match) return format("tax.self_employed_payment_dates", text);
  return { first: monthDayIn(yearOfAssessment, match[1]), second: monthDayIn(yearOfAssessment + 1, match[2]), balance: monthDayIn(yearOfAssessment + 1, match[3]) };
}

/** GST return and payment due date: the last day of the month after the period, or N days after a period that does not end at a month end. */
export async function gstReturnDueDate(periodEnd: string): Promise<string> {
  const text = (await ruleAt("gst.return_due", periodEnd)).value;
  const days = /(\d+) days after the period end/.exec(text);
  if (!/last day of the month after the period/.test(text) || !days) return format("gst.return_due", text);
  const { year, month, day } = parts(periodEnd);
  if (day === lastDayOfMonth(year, month)) {
    const next = month === 12 ? { year: year + 1, month: 1 } : { year, month: month + 1 };
    return endOfMonth(next.year, next.month);
  }
  return addDays(periodEnd, Number(days[1]));
}

export interface ConfirmationWindow {
  opens: string;
  closes: string;
  feePence: number;
}

/** The registry's annual confirmation window of a calendar year, with the fee in force on the day it opens. */
export async function annualConfirmationWindow(year: number): Promise<ConfirmationWindow> {
  const probe = iso(year, 1, 1);
  const text = (await ruleAt("company.annual_confirmation_window", probe)).value;
  const match = /^(\d{2}-\d{2}) to end of (\w+)$/.exec(text);
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0;
  if (!match || month === 0) return format("company.annual_confirmation_window", text);
  return { opens: monthDayIn(year, match[1]), closes: endOfMonth(year, month), feePence: await penceRuleAt("company.annual_confirmation_fee", probe) };
}

async function skipMissingRules<T>(work: () => Promise<T[]>): Promise<T[]> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof RuleMissingError) return [];
    throw error;
  }
}

function spec(kind: ObligationKind, periodKey: string, periodStart: string | null, periodEnd: string | null, dueDate: string): PeriodSpec {
  return { kind, frequency: OBLIGATION_KINDS[kind].frequency, periodKey, periodStart, periodEnd, dueDate };
}

const pad = (value: number) => String(value).padStart(2, "0");

function financialYearEnd(year: number, yearEnd: { month: number; day: number }): string {
  return iso(year, yearEnd.month, Math.min(yearEnd.day, lastDayOfMonth(year, yearEnd.month)));
}

async function personal(year: number, context: GeneratorContext): Promise<PeriodSpec[]> {
  const end = iso(year, 12, 31);
  const profile = await context.profileAt(end);
  if (profile.legalForm !== "sole_trader" || profile.code === "unsupported") return [];
  const start = iso(year, 1, 1);
  const online = (await ruleAt("tax.personal_return_online_due", end)).value;
  const payments = await selfEmployedPaymentDates(year, end);
  return [
    spec("personal_return", String(year), start, end, monthDayIn(year + 1, online)),
    spec("personal_tax_payment", `${year}-first`, start, end, payments.first),
    spec("personal_tax_payment", `${year}-second`, start, end, payments.second),
    spec("personal_tax_payment", `${year}-balance`, start, end, payments.balance),
  ];
}

async function class2(year: number, month: number, context: GeneratorContext): Promise<PeriodSpec[]> {
  const end = endOfMonth(year, month);
  const profile = await context.profileAt(end);
  if (profile.legalForm !== "sole_trader" || profile.code === "unsupported") return [];
  // "By day 15 of the following month": July is due by 15 August.
  const day = Number((await ruleAt("contributions.class2_due_day", end)).value);
  return [spec("class2_contribution", `${year}-${pad(month)}`, iso(year, month, 1), end, addDays(end, day))];
}

async function manpower(year: number, context: GeneratorContext): Promise<PeriodSpec[]> {
  const rule = await ruleAt("manpower.no_employees_return_dates", iso(year, 1, 1));
  const specs: PeriodSpec[] = [];
  for (const [index, monthDay] of rule.value.split(";").map((part) => part.trim()).entries()) {
    const due = monthDayIn(year, monthDay);
    const profile = await context.profileAt(due);
    if (profile.code === "unsupported" || profile.employer || profile.legalForm === "partnership") continue;
    specs.push(spec("manpower_return", `${year}-${index + 1}`, null, null, due));
  }
  return specs;
}

async function gst(year: number, context: GeneratorContext): Promise<PeriodSpec[]> {
  const specs: PeriodSpec[] = [];
  const registeredAt = async (date: string) => {
    const profile = await context.profileAt(date);
    return profile.code !== "unsupported" && profile.gst.registered ? profile : null;
  };
  const yearEndProfile = await registeredAt(iso(year, 12, 31));
  if (yearEndProfile?.gst.scheme === "annual") {
    const returnDue = (await ruleAt("gst.annual_return_due", iso(year, 12, 31))).value;
    const interimDue = (await ruleAt("gst.annual_interim_payment_due", iso(year, 12, 31))).value;
    specs.push(spec("gst_return", String(year), iso(year, 1, 1), iso(year, 12, 31), monthDayIn(year + 1, returnDue)));
    specs.push(spec("gst_interim_payment", String(year), iso(year, 1, 1), iso(year, 12, 31), monthDayIn(year, interimDue)));
    return specs;
  }
  for (let month = 1; month <= 12; month += 1) {
    const end = endOfMonth(year, month);
    const profile = await registeredAt(end);
    if (!profile || profile.gst.scheme === "annual") continue;
    if (profile.gst.frequency === "monthly") {
      specs.push(spec("gst_return", `${year}-${pad(month)}`, iso(year, month, 1), end, await gstReturnDueDate(end)));
    } else if (month % 3 === 0) {
      specs.push(spec("gst_return", `${year}-Q${month / 3}`, iso(year, month - 2, 1), end, await gstReturnDueDate(end)));
    }
  }
  return specs;
}

async function company(year: number, context: GeneratorContext): Promise<PeriodSpec[]> {
  const end = financialYearEnd(year, context.yearEnd);
  const profile = await context.profileAt(end);
  if (profile.legalForm !== "company" || profile.code === "unsupported") return [];
  const months = Number((await ruleAt("company.accounts_months_after_period_end", end)).value);
  const returnRule = /^(\d{2}-\d{2}) after the year of assessment$/.exec((await ruleAt("tax.corporate_return_due", end)).value);
  if (!returnRule) return format("tax.corporate_return_due", "");
  const start = addDays(addMonthsClamped(end, -12), 1);
  const window = await annualConfirmationWindow(year);
  return [
    spec("accounts_approval", String(year), start, end, addMonthsClamped(end, months)),
    spec("corporate_return", String(year), start, end, monthDayIn(year + 1, returnRule[1])),
    spec("annual_confirmation", String(year), window.opens, window.closes, window.closes),
  ];
}

async function employer(year: number, month: number, context: GeneratorContext): Promise<PeriodSpec[]> {
  const end = endOfMonth(year, month);
  const profile = await context.profileAt(end);
  if (!profile.employer || profile.code === "unsupported") return [];
  const days = Number((await ruleAt("employer.return_due_days", end)).value);
  const specs = [spec("employer_return", `${year}-${pad(month)}`, iso(year, month, 1), end, addDays(end, days))];
  if (month === 12) {
    const due = (await ruleAt("employer.benefits_in_kind_due", end)).value;
    specs.push(spec("benefits_in_kind", String(year), iso(year, 1, 1), end, monthDayIn(year + 1, due)));
  }
  return specs;
}

function reminders(range: { from: string; to: string }, context: GeneratorContext): PeriodSpec[] {
  const answers = context.answersAt(range.to);
  const specs: PeriodSpec[] = [];
  if (answers.business_name_renewal_date) specs.push(spec("business_name_renewal", answers.business_name_renewal_date, null, null, answers.business_name_renewal_date));
  if (isTrue(answers.business_licence) && answers.business_licence_renewal_date) specs.push(spec("business_licence_renewal", answers.business_licence_renewal_date, null, null, answers.business_licence_renewal_date));
  return specs;
}

/**
 * PRO-3: every recurring obligation of the profile in force when its period ended, with the date it falls due,
 * for the due dates inside `range`. A period that ends before the first rule row is skipped (books before 2026).
 */
export async function generateObligations(range: { from: string; to: string }, context: GeneratorContext): Promise<PeriodSpec[]> {
  const firstYear = parts(range.from).year - 2;
  const lastYear = parts(range.to).year;
  const found: PeriodSpec[] = [];
  for (let year = firstYear; year <= lastYear; year += 1) {
    found.push(...(await skipMissingRules(() => personal(year, context))));
    found.push(...(await skipMissingRules(() => manpower(year, context))));
    found.push(...(await skipMissingRules(() => gst(year, context))));
    found.push(...(await skipMissingRules(() => company(year, context))));
    for (let month = 1; month <= 12; month += 1) {
      found.push(...(await skipMissingRules(() => class2(year, month, context))));
      found.push(...(await skipMissingRules(() => employer(year, month, context))));
    }
  }
  found.push(...reminders(range, context));
  return found
    .filter((item) => item.dueDate >= range.from && item.dueDate <= range.to)
    .sort((left, right) => left.dueDate.localeCompare(right.dueDate) || left.kind.localeCompare(right.kind) || left.periodKey.localeCompare(right.periodKey));
}
