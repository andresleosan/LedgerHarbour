const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** Midnight of that day on this PC; null when it is not a date. */
export function dayStart(text: string, add = 0): number | null {
  const parts = DAY.exec(text);
  if (!parts) return null;
  const [year, month, day] = parts.slice(1).map(Number) as [number, number, number];
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return new Date(year, month - 1, day + add).getTime();
}
