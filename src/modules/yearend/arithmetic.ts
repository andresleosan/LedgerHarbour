/** `value * numerator / denominator`, half rounded up, exact for any safe integer inputs. */
export function scalePence(value: number, numerator: number, denominator: number): number {
  if (denominator <= 0) throw new RangeError("Denominator must be positive.");
  const product = BigInt(value) * BigInt(numerator);
  const divisor = BigInt(denominator);
  const negative = product < 0n;
  const absolute = negative ? -product : product;
  const quotient = (absolute * 2n + divisor) / (divisor * 2n);
  return Number(negative ? -quotient : quotient);
}

/** A percent such as 20 or 12.5 as basis points (2000, 1250). */
export function percentToBasisPoints(percent: number): number {
  return Math.round(percent * 100);
}
