import { LedgerError } from "../ledger/contract";
import { AuthorizationError, requireCapability } from "../permissions/authorize";
import type { Capability } from "../permissions/capabilities";
import type { GstScheme } from "../profile/contract";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES, requireOperationalMembership } from "../tenancy/business-lifecycle-service";
import { isClientKey } from "../shared/client-key";
import { resolveOnboardingActor, type OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { gstChecks, partialExemptionTest, type GstChecks, type PartialExemptionResult } from "./checks";
import { filedChanges, type FiledChange } from "./filed-changes";
import { GstCorrectionError, markCorrectionReported, recordCorrection, type CorrectionInput } from "./corrections";
import { resolveGstDependencies, type GstDependencies } from "./deps";
import { annualAccountingDates, gstPeriodContaining, gstReturnDueDate, type GstPeriod } from "./periods";
import { entriesWithoutGst, type EntryWithoutGst } from "./missing-gst";
import type { GstAdjustment } from "./repository";
import { scanGst, settlementOf, type GstReturn, type ScanResult } from "./return";
import { checkSchemeEligibility, type SchemeEligibility } from "./schemes";
import { RuleMissingError } from "../rules";
import { isIsoDate } from "../shared/iso-date";

export const GST_ERROR_CODES = {
  BUSINESS_ACCESS_DENIED: "BUSINESS_ACCESS_DENIED",
  INSUFFICIENT_CAPABILITY: "INSUFFICIENT_CAPABILITY",
  INACTIVE_BUSINESS: "INACTIVE_BUSINESS",
  INVALID_GST_REQUEST: "INVALID_GST_REQUEST",
  PERIOD_LOCKED: "PERIOD_LOCKED",
  NOT_FOUND: "NOT_FOUND",
} as const;
export type GstErrorCode = (typeof GST_ERROR_CODES)[keyof typeof GST_ERROR_CODES];

export class GstError extends Error {
  readonly name = "GstError";
  constructor(readonly code: GstErrorCode) {
    super(code);
  }
}

type ServiceDependencies = Partial<GstDependencies>;

async function authorize(businessId: unknown, actor: OnboardingActor, capability: Capability, overrides: ServiceDependencies) {
  // The runtime context's repository, never the in-memory default: in PostgreSQL mode the default knows no business.
  const { tenancy } = await resolveGstDependencies(overrides, ["tenancy"]);
  const actorId = await resolveOnboardingActor(tenancy, actor);
  if (typeof businessId !== "string" || !businessId.trim()) throw new GstError(GST_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  try {
    const membership = await requireOperationalMembership(tenancy, actorId, businessId as BusinessId);
    requireCapability(membership, capability);
  } catch (error) {
    if (error instanceof GstError) throw error;
    if (error instanceof BusinessLifecycleError) throw new GstError(error.code === LIFECYCLE_ERROR_CODES.INACTIVE_BUSINESS ? GST_ERROR_CODES.INACTIVE_BUSINESS : GST_ERROR_CODES.BUSINESS_ACCESS_DENIED);
    if (error instanceof AuthorizationError) throw new GstError(error.code === "CAPABILITY_REQUIRED" ? GST_ERROR_CODES.INSUFFICIENT_CAPABILITY : GST_ERROR_CODES.BUSINESS_ACCESS_DENIED);
    throw error;
  }
  return { businessId: businessId as BusinessId, actorId, tenancy };
}

function isoDate(value: unknown): string {
  if (!isIsoDate(value)) throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
  return value;
}
const MAX_PERIOD_DAYS = 366;
function isoPeriod(from: unknown, to: unknown): GstPeriod {
  const period = { from: isoDate(from), to: isoDate(to) };
  const days = (Date.parse(`${period.to}T00:00:00Z`) - Date.parse(`${period.from}T00:00:00Z`)) / 86_400_000;
  if (days < 0 || days > MAX_PERIOD_DAYS) throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
  return period;
}

function mapError(error: unknown): never {
  if (error instanceof LedgerError && error.code === "PERIOD_LOCKED") throw new GstError(GST_ERROR_CODES.PERIOD_LOCKED);
  if (error instanceof GstCorrectionError) throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
  throw error;
}

export interface GstReturnView {
  period: GstPeriod;
  scheme: GstScheme;
  registered: boolean;
  dueDate: string | null;
  annualDates: { returnDue: string; interimPaymentDue: string } | null;
  return: GstReturn & Pick<ScanResult, "unpaidReversalPence">;
  settlement: { kind: "payable" | "refundable" | "nil"; amountPence: number };
  checks: GstChecks;
  partialExemption: PartialExemptionResult;
  corrections: GstAdjustment[];
  /** This return was filed and the books now say another GST; null when they agree or it is not filed. */
  filedChange: FiledChange | null;
  /** Entered in this period before the owner said the business was registered: they have no GST. */
  withoutGst: EntryWithoutGst[];
}

/** One GST period for the owner screen. Without `from` and `to` it is the period that holds `today`. */
export async function getGstReturnView(
  businessId: BusinessId,
  actor: OnboardingActor,
  query: { from?: unknown; to?: unknown; today?: string },
  overrides: ServiceDependencies = {},
): Promise<GstReturnView> {
  const context = await authorize(businessId, actor, "read_finance", overrides);
  const deps = { ...(await resolveGstDependencies(overrides, ["ledger", "profiles", "allocations", "repository"])), tenancy: context.tenancy };
  const today = query.today ?? new Date().toISOString().slice(0, 10);
  const profile = await deps.profiles.profileAt(context.businessId, today);
  const period = query.from !== undefined || query.to !== undefined
    ? isoPeriod(query.from, query.to)
    : gstPeriodContaining(today, profile.gst.frequency);
  const closing = await deps.profiles.profileAt(context.businessId, period.to);
  const scan = await scanGst(context.businessId, period, deps);
  const checks = await gstChecks(context.businessId, period, { ...deps, scan });
  return {
    period,
    scheme: closing.gst.scheme,
    registered: closing.gst.registered,
    dueDate: closing.gst.registered && closing.gst.scheme !== "annual" ? await gstReturnDueDate(period.to) : null,
    annualDates: closing.gst.registered && closing.gst.scheme === "annual" ? await annualAccountingDates(period) : null,
    return: { boxes: scan.boxes, lines: scan.lines, warnings: scan.warnings, unpaidReversalPence: scan.unpaidReversalPence },
    settlement: settlementOf(scan.boxes),
    checks,
    partialExemption: await partialExemptionTest(context.businessId, period, { ...deps, scan }),
    corrections: await deps.repository.list(context.businessId),
    filedChange: (await filedChanges(context.businessId, overrides, period))[0] ?? null,
    withoutGst: await entriesWithoutGst(context.businessId, overrides, period),
  };
}

export async function listGstCorrections(businessId: BusinessId, actor: OnboardingActor, overrides: ServiceDependencies = {}): Promise<GstAdjustment[]> {
  const context = await authorize(businessId, actor, "read_finance", overrides);
  return (await resolveGstDependencies(overrides, ["repository"])).repository.list(context.businessId);
}

export async function addGstCorrection(
  businessId: BusinessId,
  actor: OnboardingActor,
  input: { originalFrom?: unknown; originalTo?: unknown; description?: unknown; gstEffectPence?: unknown; box?: unknown; date?: unknown; counterAccount?: unknown; clientKey?: unknown },
  overrides: ServiceDependencies = {},
): Promise<GstAdjustment> {
  const context = await authorize(businessId, actor, "edit_finance", overrides);
  if (typeof input.description !== "string" || typeof input.gstEffectPence !== "number" || (input.box !== 6 && input.box !== 7)) throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
  if (input.counterAccount !== undefined && typeof input.counterAccount !== "string") throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
  if (input.clientKey !== undefined && !isClientKey(input.clientKey)) throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
  const correction: CorrectionInput = {
    originalPeriod: isoPeriod(input.originalFrom, input.originalTo),
    description: input.description,
    gstEffectPence: input.gstEffectPence,
    box: input.box,
    date: isoDate(input.date),
    counterAccount: input.counterAccount,
    clientKey: input.clientKey,
  };
  try {
    return await recordCorrection(context.businessId, correction, context.actorId, { ...overrides, tenancy: context.tenancy });
  } catch (error) {
    return mapError(error);
  }
}

export async function reportGstCorrection(
  businessId: BusinessId,
  actor: OnboardingActor,
  adjustmentId: unknown,
  date: unknown,
  overrides: ServiceDependencies = {},
): Promise<GstAdjustment> {
  const context = await authorize(businessId, actor, "edit_finance", overrides);
  if (typeof adjustmentId !== "string" || !adjustmentId) throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
  const updated = await markCorrectionReported(context.businessId, adjustmentId, isoDate(date), context.actorId, { ...overrides, tenancy: context.tenancy });
  if (!updated) throw new GstError(GST_ERROR_CODES.NOT_FOUND);
  return updated;
}

export async function getSchemeCheck(
  businessId: BusinessId,
  actor: OnboardingActor,
  query: { scheme?: unknown; date?: unknown },
  overrides: ServiceDependencies = {},
): Promise<SchemeEligibility> {
  const context = await authorize(businessId, actor, "read_finance", overrides);
  const schemes: GstScheme[] = ["invoice", "cash", "retail", "annual"];
  if (typeof query.scheme !== "string" || !schemes.includes(query.scheme as GstScheme)) throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
  try {
    return await checkSchemeEligibility(context.businessId, query.scheme as GstScheme, isoDate(query.date), overrides);
  } catch (error) {
    // A date before GST existed has no rules to check against.
    if (error instanceof RuleMissingError) throw new GstError(GST_ERROR_CODES.INVALID_GST_REQUEST);
    throw error;
  }
}

