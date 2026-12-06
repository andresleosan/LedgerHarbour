import { penceRuleAt } from "../rules/rules";
import type { GstScheme } from "../profile/contract";
import type { BusinessId } from "../tenancy/types";
import { resolveGstDependencies, type GstDependencies } from "./deps";
import { addDays, addMonths } from "./periods";

export interface SchemeEligibility {
  allowed: boolean;
  scheme: GstScheme;
  /** Taxable sales (standard, zero-rated and international services entity supplies) of the 12 months before the effective date. */
  turnoverPence: number;
  limitPence: number | null;
  reason: string | null;
}

const LIMIT_RULES: Partial<Record<GstScheme, string>> = {
  cash: "gst.cash_accounting_limit",
  annual: "gst.annual_accounting_limit",
};

/**
 * GST-3: each scheme is switched on from an effective date and checked against its eligibility rule. Cash
 * and annual accounting are refused when the taxable sales of the 12 months before the date are above the
 * rule's limit. Invoice basis and the retail scheme have no turnover limit here. The profile workstream stores
 * the scheme; it asks this check before it saves one.
 */
export async function checkSchemeEligibility(
  businessId: BusinessId,
  scheme: GstScheme,
  effectiveDate: string,
  overrides: Partial<GstDependencies> = {},
): Promise<SchemeEligibility> {
  const ruleName = LIMIT_RULES[scheme];
  if (!ruleName) return { allowed: true, scheme, turnoverPence: 0, limitPence: null, reason: null };
  const { ledger } = await resolveGstDependencies(overrides, ["ledger"]);
  const limitPence = await penceRuleAt(ruleName, effectiveDate);
  const from = addDays(addMonths(effectiveDate, -12), 1);
  const entries = await ledger.listEntries(businessId, { from, to: addDays(effectiveDate, -1) });
  let turnoverPence = 0;
  for (const entry of entries) {
    for (const line of entry.lines) {
      if (line.gstSide === "sale" && (line.gstTreatment === "standard" || line.gstTreatment === "zero_rated" || line.gstTreatment === "ise_supply")) {
        turnoverPence += line.creditPence - line.debitPence;
      }
    }
  }
  const allowed = turnoverPence <= limitPence;
  return {
    allowed,
    scheme,
    turnoverPence,
    limitPence,
    reason: allowed ? null : "Taxable sales of the last 12 months are above the limit for this scheme.",
  };
}
