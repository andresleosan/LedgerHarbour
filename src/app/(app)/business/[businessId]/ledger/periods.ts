/** Pure date helpers for the "Close a period" form. Days are YYYY-MM-DD and are read in UTC, so no timezone moves them. */

const DAY_MS = 86_400_000;

function utc(isoDay: string): number {
  const [year, month, day] = isoDay.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** The whole calendar month before the month of `today`. */
export function lastFullMonth(today: string): { from: string; to: string } {
  const [year, month] = today.split("-").map(Number);
  const first = Date.UTC(year, month - 2, 1);
  const last = Date.UTC(year, month - 1, 1) - DAY_MS;
  return { from: iso(first), to: iso(last) };
}

/** Number of days from `from` to `to`, counting both. */
export function daysBetween(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / DAY_MS) + 1;
}

/** A month cannot run for more than 31 days and a year for more than 366; a GST period has no limit here. */
export function kindProblem(kind: "month" | "gst_period" | "year", from: string, to: string): "tooLongForMonth" | "tooLongForYear" | null {
  const days = daysBetween(from, to);
  if (kind === "month" && days > 31) return "tooLongForMonth";
  if (kind === "year" && days > 366) return "tooLongForYear";
  return null;
}
