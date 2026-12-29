import { readOnce } from "../../db/read-once";
import { getCurrentIdentity } from "../auth/session";
import { can } from "../permissions/authorize";
import { addDays } from "../profile/dates";
import { firstApplicableDay, getSetupState, listObligationPeriods, type ObligationPeriodView } from "../profile/service";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { FilingDeps } from "./deps";
import { packFor } from "./obligations";
import { authorizeFiling, figureValue, withEffectiveStatus } from "./pack";
import { leftToDo, splitTaxDates, standingRecord, type TaxDate, type TaxDates } from "./tax-dates";
import { FILING_ERROR_CODES, FilingError, type StoredPack } from "./types";

function amountOf(period: ObligationPeriodView, pack: StoredPack | undefined): number | null {
  if (!pack) return null;
  if (period.kind === "personal_tax_payment") {
    // "2026-second" -> "second_amount": the amounts the owner copied from the assessment.
    const value = figureValue(pack, `${period.periodKey.split("-")[1]}_amount`);
    return typeof value === "number" ? value : null;
  }
  // An employer's sheet with nobody on it adds up to nothing because no pay run was posted: that is not known, not zero.
  if (period.kind === "employer_return" && figureValue(pack, "employees") === 0) return null;
  if (pack.payPence !== null) return Math.max(0, pack.payPence);
  // A GST sheet has no payment when there is nothing to pay.
  return period.kind === "gst_return" ? 0 : null;
}

const ENDS_FIRST = new Set(["gst_return", "employer_return", "benefits_in_kind", "personal_return", "accounts_approval", "corporate_return"]);

function readyOn(period: ObligationPeriodView, today: string): string | null {
  const day = period.kind === "annual_confirmation" ? period.periodStart : ENDS_FIRST.has(period.kind) && period.periodEnd ? addDays(period.periodEnd, 1) : null;
  return day !== null && day > today ? day : null;
}

/**
 * The one list of what is overdue, next, done and from before the business joined, for Home, To review, Dates and
 * Returns. Needs `read_finance`.
 */
export async function loadTaxDates(businessId: BusinessId, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<TaxDates> {
  const { deps, actorId, membership } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  const today = deps.today();
  const year = Number(today.slice(0, 4));
  const [periods, packs, joinedOn, setup] = await Promise.all([
    // The range GET /filings uses: the 36 months a read allows.
    listObligationPeriods(businessId, { from: `${year - 1}-01-01`, to: `${year + 1}-12-31` }, deps.profile),
    deps.repository.listPackOutlines(businessId),
    firstApplicableDay(businessId, { tenancy: deps.tenancy, money: deps.money }),
    getSetupState(businessId, actorId, deps.profile),
  ]);
  const latest = new Map<string, StoredPack>();
  for (const pack of packs) {
    const key = `${pack.kind}:${pack.periodKey}`;
    if ((latest.get(key)?.version ?? 0) < pack.version) latest.set(key, pack);
  }
  // The three tax payments of a year share a sheet: its status is worked out once.
  const checked = new Map<string, Promise<StoredPack>>();
  const packOf = (key: string): Promise<StoredPack> | undefined => {
    const stored = latest.get(key);
    if (stored && !checked.has(key)) checked.set(key, withEffectiveStatus(deps, stored));
    return checked.get(key);
  };
  const rows = await Promise.all(periods.map(async (period): Promise<TaxDate> => {
    const target = packFor(period);
    const pack = target ? await packOf(`${target.kind}:${target.periodKey}`) : undefined;
    const record = standingRecord(period);
    const amountPence = amountOf(period, pack);
    return {
      id: `${period.kind}:${period.periodKey}`, kind: period.kind, periodKey: period.periodKey, periodStart: period.periodStart, periodEnd: period.periodEnd,
      dueDate: period.dueDate, status: period.status, authority: period.authority, feePence: period.feePence,
      filedOn: record.filedOn, filedReference: record.filedOn ? period.filedReference : null,
      paidOn: record.paidOn, paidReference: record.paidOn ? period.paidReference : null,
      left: leftToDo({ kind: period.kind, status: period.status, filedOn: record.filedOn, amountPence }),
      amountPence, readyOn: readyOn(period, today),
      sheet: target ? { ...target, packId: pack?.id ?? null, status: pack?.status ?? null } : null,
    };
  }));
  return { today, joinedOn, setup, canEdit: can(membership.role, "edit_finance"), canApprove: can(membership.role, "approve_filing"), ...splitTaxDates(rows, today, joinedOn, setup.done) };
}

/** For a page: the dates, or why there are none. */
export type TaxDatesAnswer = { state: "ready"; dates: TaxDates } | { state: "forbidden" } | { state: "failed" };

const NO_ACCESS = new Set<string>([FILING_ERROR_CODES.BUSINESS_ACCESS_DENIED, FILING_ERROR_CODES.INSUFFICIENT_CAPABILITY, FILING_ERROR_CODES.INACTIVE_BUSINESS]);

export async function readTaxDates(businessId: string): Promise<TaxDatesAnswer> {
  const identity = await getCurrentIdentity();
  if (!identity) return { state: "forbidden" };
  try {
    return { state: "ready", dates: await readOnce(() => loadTaxDates(businessId as BusinessId, identity)) };
  } catch (error) {
    return { state: error instanceof FilingError && NO_ACCESS.has(error.code) ? "forbidden" : "failed" };
  }
}
