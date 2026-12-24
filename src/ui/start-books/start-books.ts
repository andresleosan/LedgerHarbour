/** A year of twelve months that ends on the business's own year end and holds `today`. */
export function yearHolding(today: string, yearEnd: { month: number; day: number }): { startDate: string; endDate: string } {
  const endIn = (year: number) => new Date(Date.UTC(year, yearEnd.month - 1, Math.min(yearEnd.day, new Date(Date.UTC(year, yearEnd.month, 0)).getUTCDate())));
  const iso = (date: Date) => date.toISOString().slice(0, 10);
  const thisYear = Number(today.slice(0, 4));
  const end = iso(endIn(thisYear)) >= today ? thisYear : thisYear + 1;
  const start = endIn(end - 1);
  start.setUTCDate(start.getUTCDate() + 1);
  return { startDate: iso(start), endDate: iso(endIn(end)) };
}
