import { CONTROL } from "../ledger/standard-chart";
import type { CloseCheck } from "../registry/contract";
import { rateRuleAt, RuleMissingError } from "../rules/rules";
import type { BusinessId } from "../tenancy/types";
import { resolveGstDependencies, type GstDependencies } from "./deps";
import { addDays, gstPeriodContaining, previousGstPeriod, type GstPeriod } from "./periods";
import { scanGst, type GstBoxes } from "./return";

export interface GstBlocker {
  key: "uncoded_lines" | "bank_not_reconciled" | "tray_not_empty" | "not_supported";
  detail: string;
}
export interface GstChecks {
  /** Nothing in `blockers` is open: the owner may approve the return. */
  canApprove: boolean;
  blockers: GstBlocker[];
  warnings: string[];
  /** The previous period's boxes, so the screen can set the two side by side (GST-5). */
  previousBoxes: GstBoxes | null;
}

/** Close checks of other workstreams that stop a return: the bank reconciled to the period end and the tray empty. */
const BLOCKING_CHECKS: ReadonlyArray<{ key: string; blocker: GstBlocker["key"] }> = [
  { key: "bank_reconciled", blocker: "bank_not_reconciled" },
  { key: "tray_empty", blocker: "tray_not_empty" },
];

async function registeredCloseChecks(): Promise<CloseCheck[]> {
  // Loaded lazily: the registry imports this module's registration.
  const { registry } = await import("../registry/index");
  return registry.closeChecks;
}

/**
 * GST-5: what stops the owner approving a return. An uncoded line (money still on the suspense account) or a bank
 * account not reconciled to the period end blocks it; the form's two box warnings are passed on. The bank checks come
 * from the registry unless `closeChecks` is given.
 */
export async function gstChecks(
  businessId: BusinessId,
  period: GstPeriod,
  overrides: Partial<GstDependencies> & { closeChecks?: CloseCheck[] } = {},
): Promise<GstChecks> {
  const deps = await resolveGstDependencies(overrides, ["ledger", "profiles", "allocations"]);
  const { ledger, profiles } = deps;
  const scan = await scanGst(businessId, period, deps);
  const blockers: GstBlocker[] = [];

  const balances = await ledger.balances(businessId, period);
  const suspense = balances.get(CONTROL.suspense) ?? 0;
  if (suspense !== 0) blockers.push({ key: "uncoded_lines", detail: "Some money in this period has no category yet." });

  const closeChecks = overrides.closeChecks ?? (await registeredCloseChecks());
  for (const { key, blocker } of BLOCKING_CHECKS) {
    const check = closeChecks.find((candidate) => candidate.key === key);
    if (!check) continue;
    const result = await check.run(businessId, period);
    if (result.status === "open") blockers.push({ key: blocker, detail: result.detail });
  }

  const profile = await profiles.profileAt(businessId, period.to);
  if (profile.code === "unsupported") blockers.push({ key: "not_supported", detail: profile.unsupportedReason ?? "This business is not supported for GST." });

  const previous = previousGstPeriod(period, profile.gst.frequency);
  const previousBoxes = profile.gst.registered && (await profiles.profileAt(businessId, previous.to)).gst.registered
    ? (await scanGst(businessId, previous, deps)).boxes
    : null;
  return { canApprove: blockers.length === 0, blockers, warnings: scan.warnings, previousBoxes };
}

/**
 * The simple partial exemption test (GST-10): exempt supplies not over 5% of total sales. The ratio is read from
 * the rule register under `gst.partial_exemption_simple_test`; until a seed row exists the spec's 5% is used.
 */
const PARTIAL_EXEMPTION_FALLBACK = { numerator: 5, denominator: 100 };

export interface PartialExemptionResult {
  passes: boolean;
  exemptSalesPence: number;
  totalSalesPence: number;
  /** Set when the test fails: the business is marked not supported for GST and the handoff pack is offered. */
  notSupportedReason: string | null;
  offerHandoffPack: boolean;
}

export async function partialExemptionTest(
  businessId: BusinessId,
  range: GstPeriod,
  overrides: Partial<GstDependencies> = {},
): Promise<PartialExemptionResult> {
  const { exemptSalesPence, totalSalesPence } = await scanGst(businessId, range, await resolveGstDependencies(overrides, ["ledger", "profiles", "allocations"]));
  let limit = PARTIAL_EXEMPTION_FALLBACK;
  try {
    limit = await rateRuleAt("gst.partial_exemption_simple_test", range.to);
  } catch (error) {
    if (!(error instanceof RuleMissingError)) throw error;
  }
  const passes = exemptSalesPence * limit.denominator <= totalSalesPence * limit.numerator;
  return {
    passes,
    exemptSalesPence,
    totalSalesPence,
    notSupportedReason: passes ? null : "Exempt sales are above the share this app can handle. Partial exemption needs an accountant.",
    offerHandoffPack: !passes,
  };
}

/** The GST periods of a range whose last day is inside it. */
export function periodsEndingIn(range: GstPeriod, frequency: "quarterly" | "monthly"): GstPeriod[] {
  const periods: GstPeriod[] = [];
  let cursor = gstPeriodContaining(range.from, frequency);
  while (cursor.from <= range.to) {
    if (cursor.to >= range.from && cursor.to <= range.to) periods.push(cursor);
    cursor = gstPeriodContaining(addDays(cursor.to, 1), frequency);
  }
  return periods;
}
