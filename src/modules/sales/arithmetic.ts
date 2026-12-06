/** Integer helpers: an amount never passes through a floating point division. */

/** Rounds `value * numerator / denominator` half up; every argument a non-negative safe integer. */
export function roundDiv(value: number, numerator: number, denominator: number): number {
  const product = BigInt(value) * BigInt(numerator);
  const divisor = BigInt(denominator);
  const two = BigInt(2);
  return Number((product * two + divisor) / (divisor * two));
}

/** Splits `total` across `weights` in proportion, largest remainder first, so the parts add up exactly. */
export function distribute(total: number, weights: number[]): number[] {
  const sum = weights.reduce((left, right) => left + right, 0);
  if (sum <= 0) return weights.map(() => 0);
  const exact = weights.map((weight) => (BigInt(total) * BigInt(weight)));
  const base = exact.map((value) => Number(value / BigInt(sum)));
  let remainder = total - base.reduce((left, right) => left + right, 0);
  const order = exact
    .map((value, index) => ({ index, rest: value % BigInt(sum) }))
    .sort((left, right) => (left.rest === right.rest ? left.index - right.index : left.rest > right.rest ? -1 : 1));
  for (const { index } of order) {
    if (remainder <= 0) break;
    base[index] += 1;
    remainder -= 1;
  }
  return base;
}

/** `date` plus whole calendar months, the day clamped to the month's last day. */
export function addMonths(date: string, months: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const index = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(index / 12);
  const targetMonth = (index % 12) + 1;
  const last = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  const pad = (value: number, size = 2) => String(value).padStart(size, "0");
  return `${pad(targetYear, 4)}-${pad(targetMonth)}-${pad(Math.min(day, last))}`;
}
