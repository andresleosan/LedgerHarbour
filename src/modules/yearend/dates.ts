const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  return !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}

export function shiftDays(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}
export const dayBefore = (date: string) => shiftDays(date, -1);
export const dayAfter = (date: string) => shiftDays(date, 1);

/** Months from the month of `from` to the month of `to`, both included. A part month counts as a month. */
export function monthsInclusive(from: string, to: string): number {
  const [fy, fm] = [Number(from.slice(0, 4)), Number(from.slice(5, 7))];
  const [ty, tm] = [Number(to.slice(0, 4)), Number(to.slice(5, 7))];
  return Math.max(0, (ty - fy) * 12 + (tm - fm) + 1);
}

const lastDayOfMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** The fraction of a twelve-month year a period covers: exactly one year is 12/12; whole months when it starts on the 1st and ends on a month end, otherwise days over 365. */
export function periodFraction(from: string, to: string): { numerator: number; denominator: number } {
  const nextYear = `${Number(from.slice(0, 4)) + 1}${from.slice(4)}`;
  if (isIsoDate(nextYear) && dayBefore(nextYear) === to) return { numerator: 12, denominator: 12 };
  const wholeMonths = from.endsWith("-01") && Number(to.slice(8, 10)) === lastDayOfMonth(Number(to.slice(0, 4)), Number(to.slice(5, 7)));
  if (wholeMonths) return { numerator: monthsInclusive(from, to), denominator: 12 };
  const days = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return { numerator: days, denominator: 365 };
}
