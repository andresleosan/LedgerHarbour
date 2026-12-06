/** ISO date arithmetic on strings, in UTC, so no local time zone moves a deadline. */

const pad = (value: number) => String(value).padStart(2, "0");

export function iso(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${pad(month)}-${pad(day)}`;
}

export function parts(date: string): { year: number; month: number; day: number } {
  const [year, month, day] = date.split("-").map(Number);
  return { year, month, day };
}

export function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function endOfMonth(year: number, month: number): string {
  return iso(year, month, lastDayOfMonth(year, month));
}

export function addDays(date: string, days: number): string {
  const { year, month, day } = parts(date);
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return iso(moved.getUTCFullYear(), moved.getUTCMonth() + 1, moved.getUTCDate());
}

export function addMonths(year: number, month: number, months: number): { year: number; month: number } {
  const index = year * 12 + (month - 1) + months;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The date `months` later, with the day kept or clamped to the end of the shorter month. */
export function addMonthsClamped(date: string, months: number): string {
  const { year, month, day } = parts(date);
  const target = addMonths(year, month, months);
  return iso(target.year, target.month, Math.min(day, lastDayOfMonth(target.year, target.month)));
}

export function daysBetween(from: string, to: string): number {
  const a = parts(from);
  const b = parts(to);
  return Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / 86_400_000);
}

/** "MM-DD" of a rule value in a given year; 29 February clamps to the last day. */
export function monthDayIn(year: number, monthDay: string): string {
  const match = /^(\d{2})-(\d{2})$/.exec(monthDay.trim());
  if (!match) throw new RangeError(`Not a month-day rule value: ${monthDay}`);
  const month = Number(match[1]);
  return iso(year, month, Math.min(Number(match[2]), lastDayOfMonth(year, month)));
}
