import { listObligationPeriods } from "../profile/service";
import type { StoredPeriod } from "../profile/repository";
import type { BusinessId } from "../tenancy/types";
import type { FilingDeps } from "./deps";
import type { PackKind } from "./types";

/**
 * The obligation a pack kind moves along (PRO-3). A pack kind is not an obligation kind: the self-employment section is
 * the `personal_return`, the accounts are the `accounts_approval`. Kinds with no obligation have none to move.
 */
const OBLIGATION_OF: Record<PackKind, string | null> = {
  gst_return: "gst_return",
  self_employment: "personal_return",
  sole_trader_payments: null,
  company_accounts: "accounts_approval",
  corporate_return: "corporate_return",
  employer_return: "employer_return",
  benefits_in_kind: "benefits_in_kind",
  manpower_return: "manpower_return",
  annual_confirmation: "annual_confirmation",
  distributions: null,
  partnership: null,
};

export function obligationKindFor(kind: PackKind): string | null {
  return OBLIGATION_OF[kind];
}

/** The pack kind and period key a stored obligation period is prepared with, or null when no pack covers it. */
export function packFor(period: Pick<StoredPeriod, "kind" | "periodKey">): { kind: PackKind; periodKey: string } | null {
  if (period.kind === "personal_tax_payment") return { kind: "sole_trader_payments", periodKey: period.periodKey.split("-")[0] };
  const kind = (Object.keys(OBLIGATION_OF) as PackKind[]).find((candidate) => OBLIGATION_OF[candidate] === period.kind);
  return kind ? { kind, periodKey: period.periodKey } : null;
}

/** The pack kind of a name that may be a pack kind or an obligation kind. */
export function normalisePackKind(name: string): PackKind | null {
  if ((Object.keys(OBLIGATION_OF) as string[]).includes(name)) return name as PackKind;
  return packFor({ kind: name, periodKey: "" })?.kind ?? null;
}

/**
 * The stored period of an obligation, created on first sight: a period exists only once the obligation list has been
 * read for its dates. Null when the profile produces no such period.
 */
export async function findObligationPeriod(deps: FilingDeps, businessId: BusinessId, obligationKind: string, periodKey: string): Promise<StoredPeriod | null> {
  const stored = await deps.profile.repository.findPeriod(businessId, obligationKind, periodKey);
  if (stored) return stored;
  const year = /^(\d{4})/.exec(periodKey);
  if (!year) return null;
  const start = Number(year[1]);
  await listObligationPeriods(businessId, { from: `${start}-01-01`, to: `${start + 2}-12-31` }, deps.profile);
  return deps.profile.repository.findPeriod(businessId, obligationKind, periodKey);
}
