import type { BusinessId } from "../tenancy/types";
import { resolveGstDependencies, type GstDependencies } from "./deps";
import type { GstPeriod } from "./periods";
import { scanGst } from "./return";

/** A return already filed whose GST the books now say is another, and what to carry to put it right. */
export interface FiledChange {
  period: GstPeriod;
  /** One correction per box that changed; above zero is more GST to pay than was filed, below zero less. */
  corrections: Array<{ box: 6 | 7; gstEffectPence: number }>;
  /** Their sum: what the filed return is short of (above zero) or over by. */
  gstEffectPence: number;
}

/** Filed returns looked at: two years of quarters. */
const RETURNS = 8;

/**
 * Compares each filed return with the books as they stand, less the corrections already recorded for it. A return whose
 * period has no entry written after it was prepared cannot have changed, so it costs nothing. Only the GST counts (boxes 6
 * and 7): a figure that moves no GST asks nothing of the owner.
 */
export async function filedChanges(businessId: BusinessId, overrides: Partial<GstDependencies> = {}, only?: GstPeriod): Promise<FiledChange[]> {
  const deps = await resolveGstDependencies(overrides, ["ledger", "profiles", "allocations", "repository", "obligations", "filings"]);
  const filed = (await deps.obligations.listPeriods(businessId, { from: "0001-01-01", to: "9999-12-31" }))
    .filter((period) => period.kind === "gst_return" && (period.status === "filed" || period.status === "paid") && period.periodStart && period.periodEnd
      && (!only || (period.periodStart === only.from && period.periodEnd === only.to)))
    .sort((left, right) => right.periodEnd!.localeCompare(left.periodEnd!)).slice(0, RETURNS);
  if (filed.length === 0) return [];
  const packs = (await deps.filings.listPackOutlines(businessId, { kind: "gst_return" })).filter((pack) => pack.status === "approved");
  const entries = await deps.ledger.listEntries(businessId, { from: filed.at(-1)!.periodStart! });
  const recorded = await deps.repository.list(businessId);
  const changes: FiledChange[] = [];
  for (const { periodKey, periodStart, periodEnd } of filed) {
    const period = { from: periodStart!, to: periodEnd! };
    const pack = packs.filter((candidate) => candidate.periodKey === periodKey).sort((left, right) => right.version - left.version)[0];
    if (!pack || !entries.some((entry) => entry.date >= period.from && entry.date <= period.to && entry.createdAt > pack.createdAt)) continue;
    const { boxes } = await scanGst(businessId, period, deps);
    const corrections = ([6, 7] as const).flatMap((box) => {
      const declared = pack.figures.find((figure) => figure.key === `box${box}`)?.value;
      if (typeof declared !== "number") return [];
      const moved = (box === 6 ? 1 : -1) * (boxes[box - 1] - declared);
      const carried = recorded.filter((item) => item.box === box && item.originalPeriodFrom === period.from && item.originalPeriodTo === period.to).reduce((sum, item) => sum + item.gstEffectPence, 0);
      return moved === carried ? [] : [{ box, gstEffectPence: moved - carried }];
    });
    if (corrections.length > 0) changes.push({ period, corrections, gstEffectPence: corrections.reduce((sum, item) => sum + item.gstEffectPence, 0) });
  }
  return changes;
}
