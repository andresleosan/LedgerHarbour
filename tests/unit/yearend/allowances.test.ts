import { describe, expect, it } from "vitest";

import { computeAllowances, type PoolInput } from "../../../src/modules/yearend/allowances";
import { periodFraction } from "../../../src/modules/yearend/dates";

const rate = { numerator: 25, denominator: 100 };
const full = { numerator: 12, denominator: 12 };
const pool = (overrides: Partial<PoolInput> = {}): PoolInput => ({ poolKey: "general", label: "General pool", broughtForwardPence: 0, additionsPence: 0, disposalProceedsPence: 0, ...overrides });

describe("capital allowances on pools (YE-5)", () => {
  it("takes 25% of brought forward plus additions less proceeds", () => {
    const result = computeAllowances({ pools: [pool({ broughtForwardPence: 1_000_000, additionsPence: 200_000, disposalProceedsPence: 100_000 })], rate, fraction: full, profitBeforeAllowancesPence: null });
    expect(result.pools[0]).toMatchObject({ allowanceClaimedPence: 275_000, carriedForwardPence: 825_000, balancingChargePence: 0 });
  });

  it("gives a non-commercial vehicle costing 3000000 its own pool entered at the 2200000 cap", () => {
    // The cap is read from the rule register by the service; the pool simply receives the capped cost.
    const result = computeAllowances({ pools: [pool({ poolKey: "car:a", label: "Car", additionsPence: Math.min(3_000_000, 2_200_000) })], rate, fraction: full, profitBeforeAllowancesPence: null });
    expect(result.pools[0]).toMatchObject({ allowanceClaimedPence: 550_000, carriedForwardPence: 1_650_000 });
  });

  it("charges the excess of proceeds over the pool as a balancing charge", () => {
    const result = computeAllowances({ pools: [pool({ broughtForwardPence: 50_000, disposalProceedsPence: 80_000 })], rate, fraction: full, profitBeforeAllowancesPence: 0 });
    expect(result.pools[0]).toMatchObject({ balancingChargePence: 30_000, allowanceClaimedPence: 0, carriedForwardPence: 0 });
    expect(result.totalBalancingChargePence).toBe(30_000);
  });

  it("gives nine twelfths of the annual allowance for a nine-month first period", () => {
    const fraction = periodFraction("2026-04-01", "2026-12-31");
    expect(fraction).toEqual({ numerator: 9, denominator: 12 });
    const result = computeAllowances({ pools: [pool({ additionsPence: 1_200_000 })], rate, fraction, profitBeforeAllowancesPence: null });
    expect(result.pools[0].allowanceClaimedPence).toBe(225_000); // 25% of 1200000 is 300000; nine twelfths is 225000
    expect(result.pools[0].carriedForwardPence).toBe(975_000);
  });

  it("pro-rates an eighteen-month period to 37.5% as on the official guide", () => {
    const result = computeAllowances({ pools: [pool({ additionsPence: 1_000_000 })], rate, fraction: periodFraction("2025-07-01", "2026-12-31"), profitBeforeAllowancesPence: null });
    expect(result.pools[0].allowanceClaimedPence).toBe(375_000);
  });

  it("limits the claim to the year's profit and carries the rest forward", () => {
    const result = computeAllowances({ pools: [pool({ broughtForwardPence: 1_000_000 })], rate, fraction: full, profitBeforeAllowancesPence: 100_000 });
    expect(result.pools[0]).toMatchObject({ allowanceClaimedPence: 100_000, carriedForwardPence: 900_000 });
  });

  it("claims nothing in a loss year and keeps the whole pool", () => {
    const result = computeAllowances({ pools: [pool({ broughtForwardPence: 400_000 })], rate, fraction: full, profitBeforeAllowancesPence: -50_000 });
    expect(result.pools[0]).toMatchObject({ allowanceClaimedPence: 0, carriedForwardPence: 400_000 });
  });

  it("counts a balancing charge as profit when limiting", () => {
    const result = computeAllowances({
      pools: [pool({ poolKey: "a", broughtForwardPence: 50_000, disposalProceedsPence: 80_000 }), pool({ poolKey: "b", broughtForwardPence: 400_000 })],
      rate, fraction: full, profitBeforeAllowancesPence: 0,
    });
    expect(result.pools.find((item) => item.poolKey === "b")).toMatchObject({ allowanceClaimedPence: 30_000, carriedForwardPence: 370_000 });
  });

  it("deducts only the business share of a partly private pool but writes down the whole allowance", () => {
    const result = computeAllowances({ pools: [pool({ poolKey: "private:x", additionsPence: 400_000, privateUseBasisPoints: 2_000 })], rate, fraction: full, profitBeforeAllowancesPence: null });
    expect(result.pools[0]).toMatchObject({ allowanceGivenPence: 100_000, allowanceClaimedPence: 80_000, carriedForwardPence: 300_000 });
  });
});
