export type CalendarGroupId = "overdue" | "soon" | "later" | "done";

const SOON_DAYS = 30;

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Splits the periods of the calendar into the four groups of the page, keeping the server's order inside each. */
export function groupPeriods<P extends { status: string; dueDate: string }>(periods: readonly P[], today: string): Record<CalendarGroupId, P[]> {
  const groups: Record<CalendarGroupId, P[]> = { overdue: [], soon: [], later: [], done: [] };
  const soonLimit = addDays(today, SOON_DAYS);
  for (const period of periods) {
    if (period.status === "filed" || period.status === "paid") groups.done.push(period);
    else if (period.dueDate < today) groups.overdue.push(period);
    else if (period.dueDate <= soonLimit) groups.soon.push(period);
    else groups.later.push(period);
  }
  return groups;
}
