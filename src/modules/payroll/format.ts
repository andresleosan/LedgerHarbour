/** "0.2200" (a stored fraction) as "22.00". */
export function percentLabel(fraction: string): string {
  const [whole, decimals = ""] = fraction.split(".");
  const basis = Number(whole) * 10000 + Number(decimals.padEnd(4, "0"));
  return (basis / 100).toFixed(2);
}
