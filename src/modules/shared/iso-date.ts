/**
 * A day of the calendar written as 2026-01-31. JavaScript reads the 30th of February as the 2nd of March and PostgreSQL refuses
 * it, so the day has to come back the same as it was written.
 */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}
