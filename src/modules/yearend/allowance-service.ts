import { penceRuleAt, rateRuleAt } from "../rules";
import type { BusinessId } from "../tenancy/types";
import { computeAllowances, type PoolInput, type PoolResult } from "./allowances";
import { percentToBasisPoints } from "./arithmetic";
import { periodFraction } from "./dates";
import { assertYearOpen, loadYear, previousYear, type YearEndDeps } from "./deps";
import type { Asset } from "./types";

export interface YearAllowances {
  pools: PoolResult[];
  totalClaimedPence: number;
  totalBalancingChargePence: number;
}

/** Cars and partly private assets are pooled on their own; everything else goes where the asset says (general by default). */
export function poolKeyOf(asset: Asset): string {
  if (asset.isCar) return `car:${asset.id}`;
  if (asset.privateUsePercent > 0) return `private:${asset.id}`;
  return asset.poolKey;
}

function labelOf(key: string, assets: Asset[]): string {
  if (key === "general") return "General pool";
  const colon = key.indexOf(":");
  const kind = colon < 0 ? key : key.slice(0, colon);
  const id = colon < 0 ? "" : key.slice(colon + 1);
  const asset = assets.find((item) => item.id === id);
  if (kind === "car" && asset) return `Car: ${asset.description}`.slice(0, 100);
  if (kind === "private" && asset) return `Partly private: ${asset.description}`.slice(0, 100);
  return key.slice(0, 100);
}

/**
 * YE-5 for one financial year, without saving. Brought forward comes from last year's pools; a year with none uses the pools
 * stored for this year, which is how an opening position enters them. Rate and car cap are read from the rule register.
 */
export async function computeYearAllowances(
  deps: YearEndDeps,
  businessId: BusinessId,
  yearId: string,
  profitBeforeAllowancesPence: number | null,
): Promise<YearAllowances & { stored: boolean }> {
  const year = await loadYear(deps, businessId, yearId);
  const rate = await rateRuleAt("tax.capital_allowance_rate", year.endDate);
  const carCap = await penceRuleAt("tax.car_cost_cap", year.endDate);
  const [assets, ownPools, prior] = await Promise.all([
    deps.repository.listAssets(businessId),
    deps.repository.listPools(businessId, yearId),
    previousYear(deps, businessId, year).then((previous) => (previous ? deps.repository.listPools(businessId, previous.id) : [])),
  ]);

  const inputs = new Map<string, PoolInput>();
  const pool = (key: string): PoolInput => {
    let existing = inputs.get(key);
    if (!existing) {
      const asset = assets.find((item) => key === poolKeyOf(item));
      existing = { poolKey: key, label: labelOf(key, assets), broughtForwardPence: 0, additionsPence: 0, disposalProceedsPence: 0, privateUseBasisPoints: key !== "general" && asset ? percentToBasisPoints(asset.privateUsePercent) : 0 };
      inputs.set(key, existing);
    }
    return existing;
  };
  for (const stored of ownPools) pool(stored.poolKey).broughtForwardPence = stored.broughtForwardPence;
  for (const stored of prior) pool(stored.poolKey).broughtForwardPence = stored.carriedForwardPence;
  for (const asset of assets) {
    const key = poolKeyOf(asset);
    if (asset.acquiredOn >= year.startDate && asset.acquiredOn <= year.endDate) pool(key).additionsPence += asset.isCar ? Math.min(asset.costPence, carCap) : asset.costPence;
    if (asset.disposedOn !== null && asset.disposedOn >= year.startDate && asset.disposedOn <= year.endDate) pool(key).disposalProceedsPence += asset.disposalProceedsPence ?? 0;
  }

  const result = computeAllowances({
    pools: [...inputs.values()],
    rate,
    fraction: periodFraction(year.startDate, year.endDate),
    profitBeforeAllowancesPence,
  });
  return { ...result, stored: ownPools.length > 0 };
}

/** Saves the pools of the year; each pool's carried-forward figure is next year's brought-forward. */
export async function saveYearAllowances(deps: YearEndDeps, businessId: BusinessId, yearId: string, allowances: YearAllowances): Promise<void> {
  const year = await loadYear(deps, businessId, yearId);
  await assertYearOpen(deps, businessId, year);
  for (const pool of allowances.pools) {
    await deps.repository.savePool({
      businessId, financialYearId: yearId, poolKey: pool.poolKey, label: pool.label,
      broughtForwardPence: pool.broughtForwardPence, additionsPence: pool.additionsPence, disposalProceedsPence: pool.disposalProceedsPence,
      allowanceClaimedPence: pool.allowanceClaimedPence, balancingChargePence: pool.balancingChargePence, carriedForwardPence: pool.carriedForwardPence,
    });
  }
}
