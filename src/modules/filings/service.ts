import { listObligationPeriods } from "../profile/service";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { FilingDeps } from "./deps";
import { packFor } from "./obligations";
import { authorizeFiling, summarise, withEffectiveStatus, type PackView } from "./pack";
import type { PackKind } from "./types";

export interface FilingRow {
  kind: PackKind;
  periodKey: string;
  obligationKind: string;
  dueDate: string;
  periodStart: string | null;
  periodEnd: string | null;
  obligationStatus: string;
  filedOn: string | null;
  paidOn: string | null;
  /** The latest pack of the kind and period, with its effective status, or null before one is built. */
  pack: PackView["pack"] | null;
}

/**
 * PRO-3 with FIL: every obligation due in a range (at most 36 months) that a pack prepares, with the latest pack of each.
 * Needs `read_finance`.
 */
export async function listFilings(businessId: BusinessId, actor: OnboardingActor, range: { from: string; to: string }, overrides: Partial<FilingDeps> = {}): Promise<FilingRow[]> {
  const { deps } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  const [periods, packs] = await Promise.all([listObligationPeriods(businessId, range, deps.profile), deps.repository.listPackOutlines(businessId)]);
  const latestOf = new Map<string, (typeof packs)[number]>();
  for (const pack of packs) {
    const key = `${pack.kind}:${pack.periodKey}`;
    if ((latestOf.get(key)?.version ?? 0) < pack.version) latestOf.set(key, pack);
  }
  const rows: FilingRow[] = [];
  const seen = new Set<string>();
  for (const period of periods) {
    const target = packFor(period);
    if (!target) continue;
    const key = `${target.kind}:${target.periodKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const latest = latestOf.get(key);
    rows.push({
      kind: target.kind, periodKey: target.periodKey, obligationKind: period.kind, dueDate: period.dueDate, periodStart: period.periodStart, periodEnd: period.periodEnd,
      obligationStatus: period.status, filedOn: period.filedOn, paidOn: period.paidOn,
      pack: latest ? summarise(await withEffectiveStatus(deps, latest)) : null,
    });
  }
  return rows;
}
