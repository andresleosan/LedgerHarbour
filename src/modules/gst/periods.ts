import { ruleAt } from "../rules/rules";

export type GstFrequency = "quarterly" | "monthly";
export interface GstPeriod {
  from: string;
  to: string;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parts(date: string): [number, number, number] {
  const match = ISO_DATE.exec(date);
  if (!match) throw new RangeError("Date must be an ISO date.");
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

const pad = (value: number) => String(value).padStart(2, "0");
const iso = (year: number, month: number, day: number) => `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

export function addDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

/** Adds whole months and keeps the day, or the last day of a shorter month. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = parts(date);
  const index = year * 12 + (month - 1) + months;
  const nextYear = Math.floor(index / 12);
  const nextMonth = (index % 12) + 1;
  return iso(nextYear, nextMonth, Math.min(day, daysInMonth(nextYear, nextMonth)));
}

/**
 * The calendar period of the given frequency that holds `date`: calendar months, or calendar quarters
 * (January to March, and so on). A business whose returns follow other quarters is read from its
 * obligation periods by the calendar workstream; this is the default the books use.
 */
export function gstPeriodContaining(date: string, frequency: GstFrequency): GstPeriod {
  const [year, month] = parts(date);
  const length = frequency === "monthly" ? 1 : 3;
  const first = Math.floor((month - 1) / length) * length + 1;
  const last = first + length - 1;
  return { from: iso(year, first, 1), to: iso(year, last, daysInMonth(year, last)) };
}

/** Every period of the frequency that overlaps `range`, oldest first. */
export function gstPeriodsBetween(range: { from: string; to: string }, frequency: GstFrequency): GstPeriod[] {
  const periods: GstPeriod[] = [];
  let cursor = range.from;
  while (cursor <= range.to) {
    const period = gstPeriodContaining(cursor, frequency);
    periods.push(period);
    cursor = addDays(period.to, 1);
  }
  return periods;
}

/** The period just before `period` with the same frequency. */
export function previousGstPeriod(period: GstPeriod, frequency: GstFrequency): GstPeriod {
  return gstPeriodContaining(addDays(period.from, -1), frequency);
}

/**
 * Due date of a return (rule `gst.return_due`): the last day of the month after the period when the
 * period ends on a month end, otherwise 30 days after the period end.
 */
export async function gstReturnDueDate(periodTo: string): Promise<string> {
  await ruleAt("gst.return_due", periodTo);
  const [year, month, day] = parts(periodTo);
  if (day === daysInMonth(year, month)) {
    const next = addMonths(iso(year, month, 1), 1);
    const [nextYear, nextMonth] = parts(next);
    return iso(nextYear, nextMonth, daysInMonth(nextYear, nextMonth));
  }
  return addDays(periodTo, 30);
}

/** Month and day of a rule value such as "01-31". */
function monthDay(value: string): [number, number] {
  const match = /^(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new RangeError("Rule is not a month and day.");
  return [Number(match[1]), Number(match[2])];
}

/** First date with the given month and day that is strictly after `date`. */
function firstAfter(date: string, month: number, day: number): string {
  const [year] = parts(date);
  const candidate = iso(year, month, day);
  return candidate > date ? candidate : iso(year + 1, month, day);
}

/** First date with the given month and day that is on or after `date`. */
function firstOnOrAfter(date: string, month: number, day: number): string {
  const [year] = parts(date);
  const candidate = iso(year, month, day);
  return candidate >= date ? candidate : iso(year + 1, month, day);
}

/**
 * Annual accounting (GST-3): one return after the accounting year (rule `gst.annual_return_due`) and one
 * interim payment inside it (rule `gst.annual_interim_payment_due`).
 */
export async function annualAccountingDates(year: GstPeriod): Promise<{ returnDue: string; interimPaymentDue: string }> {
  const [returnMonth, returnDay] = monthDay((await ruleAt("gst.annual_return_due", year.to)).value);
  const [interimMonth, interimDay] = monthDay((await ruleAt("gst.annual_interim_payment_due", year.from)).value);
  return {
    returnDue: firstAfter(year.to, returnMonth, returnDay),
    interimPaymentDue: firstOnOrAfter(year.from, interimMonth, interimDay),
  };
}
