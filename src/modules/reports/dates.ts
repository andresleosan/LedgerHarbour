import { ReportError } from "./types";

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function assertIsoDate(value: unknown, name: string): string {
  if (typeof value !== "string" || !ISO_DATE.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || shift(value, 0) !== value) {
    throw new ReportError("INVALID_REQUEST", `${name} must be an ISO date.`);
  }
  return value;
}

function shift(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

export const dayBefore = (date: string) => shift(date, -1);
export const dayAfter = (date: string) => shift(date, 1);

/** Same day and month `years` years later; 29 February becomes 28 February in a common year. */
export function shiftYears(date: string, years: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const target = year + years;
  const last = new Date(Date.UTC(target, month, 0)).getUTCDate();
  return `${String(target).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(Math.min(day, last)).padStart(2, "0")}`;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** `YYYY-MM` of every month the range touches. */
export function monthsOf(range: { from: string; to: string }): string[] {
  const months: string[] = [];
  let [year, month] = range.from.split("-").map(Number);
  const [lastYear, lastMonth] = range.to.split("-").map(Number);
  while (year < lastYear || (year === lastYear && month <= lastMonth)) {
    months.push(`${year}-${String(month).padStart(2, "0")}`);
    if (++month > 12) { month = 1; year += 1; }
  }
  return months;
}

export function monthWindow(month: string, range: { from: string; to: string }): { from: string; to: string } {
  const [year, number] = month.split("-").map(Number);
  const first = `${month}-01`;
  const last = `${month}-${String(new Date(Date.UTC(year, number, 0)).getUTCDate()).padStart(2, "0")}`;
  return { from: first < range.from ? range.from : first, to: last > range.to ? range.to : last };
}

/** The first day of the financial year that contains `date`, for a year ending on `month`/`day`. */
export function yearStartFor(date: string, yearEnd: { month: number; day: number }): string {
  const year = Number(date.slice(0, 4));
  const endOf = (y: number) => {
    const last = new Date(Date.UTC(y, yearEnd.month, 0)).getUTCDate();
    return `${String(y).padStart(4, "0")}-${String(yearEnd.month).padStart(2, "0")}-${String(Math.min(yearEnd.day, last)).padStart(2, "0")}`;
  };
  return dayAfter(date <= endOf(year) ? endOf(year - 1) : endOf(year));
}
