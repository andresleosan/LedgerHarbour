import type { CheckFix, CloseCheck } from "../registry/contract";
import type { BusinessId } from "../tenancy/types";

/** Why a profit is known to be short: money the books hold outside every category. */
export interface ProfitGap { detail: string; es: string; fix?: CheckFix; count?: number }

/** The one answer Home and the reports give about it, from the check of the year end. */
export async function profitGap(checks: readonly CloseCheck[], businessId: BusinessId, range: { from: string; to: string }): Promise<ProfitGap | null> {
  const found = await checks.find((check) => check.key === "suspense_nil")?.run(businessId, range);
  if (found?.status !== "open") return null;
  return { detail: found.detail, es: found.es, ...(found.fix ? { fix: found.fix } : {}), ...(found.count === undefined ? {} : { count: found.count }) };
}
