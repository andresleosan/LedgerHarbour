import { scalePence } from "./arithmetic";

/**
 * Capital allowances on pools (YE-5), pure. Order of operations as on the official guide: opening balance, plus additions,
 * less disposal proceeds, gives the unrelieved expenditure; the allowance is the rate on that figure, pro-rated for the
 * period, and the rest carries forward. Proceeds above the unrelieved expenditure are a balancing charge.
 */
export interface PoolInput {
  poolKey: string;
  label: string;
  broughtForwardPence: number;
  additionsPence: number;
  disposalProceedsPence: number;
  /** Share of the allowance that is private and not deductible, in basis points. */
  privateUseBasisPoints?: number;
}

export interface PoolResult extends PoolInput {
  /** Deductible allowance for the year. */
  allowanceClaimedPence: number;
  /** What leaves the pool: the full allowance (more than the claim for a partly private pool). */
  allowanceGivenPence: number;
  balancingChargePence: number;
  carriedForwardPence: number;
}

export interface AllowanceInput {
  pools: PoolInput[];
  rate: { numerator: number; denominator: number };
  /** The share of a twelve-month year the period covers, such as 9/12. */
  fraction: { numerator: number; denominator: number };
  /** Profit before allowances, balancing charges not yet added. `null` means no limit. */
  profitBeforeAllowancesPence: number | null;
}

export interface AllowanceResult {
  pools: PoolResult[];
  totalClaimedPence: number;
  totalBalancingChargePence: number;
}

export function computeAllowances(input: AllowanceInput): AllowanceResult {
  const ordered = [...input.pools].sort((left, right) => left.poolKey.localeCompare(right.poolKey));
  const staged = ordered.map((pool) => {
    const unrelieved = pool.broughtForwardPence + pool.additionsPence - pool.disposalProceedsPence;
    if (unrelieved < 0) return { pool, unrelieved: 0, charge: -unrelieved, full: 0, deductible: 0, privateBp: 0 };
    const privateBp = pool.privateUseBasisPoints ?? 0;
    const full = Math.min(unrelieved, scalePence(unrelieved, input.rate.numerator * input.fraction.numerator, input.rate.denominator * input.fraction.denominator));
    return { pool, unrelieved, charge: 0, full, deductible: scalePence(full, 10_000 - privateBp, 10_000), privateBp };
  });
  const totalCharge = staged.reduce((sum, item) => sum + item.charge, 0);
  // Allowances above the year's profit (a balancing charge counts as profit) are limited; the rest stays in the pool.
  let remaining = input.profitBeforeAllowancesPence === null ? Number.POSITIVE_INFINITY : Math.max(0, input.profitBeforeAllowancesPence + totalCharge);
  const pools = staged.map(({ pool, unrelieved, charge, full, deductible, privateBp }): PoolResult => {
    const claimed = Math.min(deductible, remaining);
    remaining -= claimed;
    const given = claimed === deductible ? full : privateBp === 0 ? claimed : Math.min(full, scalePence(claimed, 10_000, 10_000 - privateBp));
    return { ...pool, allowanceClaimedPence: claimed, allowanceGivenPence: given, balancingChargePence: charge, carriedForwardPence: unrelieved - given };
  });
  return {
    pools,
    totalClaimedPence: pools.reduce((sum, pool) => sum + pool.allowanceClaimedPence, 0),
    totalBalancingChargePence: totalCharge,
  };
}
