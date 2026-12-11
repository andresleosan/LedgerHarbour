import { penceRuleAt, rateRuleAt } from "../rules";
import type { BusinessId } from "../tenancy/types";
import { isTrue } from "./answers";
import type { ProfileDependencies } from "./dependencies";
import { addDays, addMonthsClamped } from "./dates";
import { answersFromState, decideFromState, loadProfileState } from "./reader";

export type WatchKind = "gst_registration" | "accountant_guidance" | "gst_scheme_limit" | "large_retailer";

export interface WatchWarning {
  kind: WatchKind;
  /** `approaching`: at the warning ratio of the limit; `reached`: at or over it. */
  level: "approaching" | "reached";
  currentPence: number;
  limitPence: number;
  /** What the owner may do next, as keys of the `profile.watch.actions` messages. */
  actions: Array<"continue" | "export_handoff_pack" | "review_registration">;
  /** The GST scheme whose limit is near, for `gst_scheme_limit`. */
  scheme?: "cash" | "annual";
}

export interface RollingSales {
  /** Income of any kind in the 12 months to the date. */
  turnoverPence: number;
  /** Income whose GST treatment is standard or zero-rated. */
  taxableSalesPence: number;
}

/** PRO-5: rolling 12 months to `date` (inclusive), read from the ledger's income accounts. */
export async function rollingSales(businessId: BusinessId, date: string, deps: Pick<ProfileDependencies, "ledger" | "chart">): Promise<RollingSales> {
  const from = addDays(addMonthsClamped(date, -12), 1);
  const [balances, accounts] = await Promise.all([deps.ledger.balances(businessId, { from, to: date }), deps.chart.listAccounts(businessId)]);
  let turnoverPence = 0;
  let taxableSalesPence = 0;
  for (const account of accounts) {
    if (account.type !== "income") continue;
    const credit = -(balances.get(account.key) ?? 0);
    turnoverPence += credit;
    if (account.defaultGstTreatment === "standard" || account.defaultGstTreatment === "zero_rated") taxableSalesPence += credit;
  }
  return { turnoverPence, taxableSalesPence };
}

/** `value` is at least `ratio` of `limit`, in integers (BigInt, so a large business cannot overflow). */
function atLeastRatio(value: number, limit: number, ratio: { numerator: number; denominator: number }): boolean {
  return BigInt(value) * BigInt(ratio.denominator) >= BigInt(limit) * BigInt(ratio.numerator);
}

function levelOf(value: number, limit: number, ratio: { numerator: number; denominator: number }): "approaching" | "reached" | null {
  if (value >= limit) return "reached";
  return atLeastRatio(value, limit, ratio) ? "approaching" : null;
}

/** The warnings in force at `date`: GST registration, accountant guidance, scheme limits and the large-retailer line. */
export async function thresholdWarnings(businessId: BusinessId, date: string, deps: Pick<ProfileDependencies, "repository" | "ledger" | "chart">): Promise<WatchWarning[]> {
  const state = await loadProfileState(deps.repository, businessId);
  const { profile } = await decideFromState(state, date);
  if (profile.code === "unsupported") return [];
  const answers = answersFromState(state, date);
  const ratio = await rateRuleAt("watch.warning_ratio", date);
  const sales = await rollingSales(businessId, date, deps);
  const warnings: WatchWarning[] = [];

  if (!profile.gst.registered) {
    const limit = await penceRuleAt("gst.registration_threshold", date);
    const level = levelOf(sales.taxableSalesPence, limit, ratio);
    if (level) warnings.push({ kind: "gst_registration", level, currentPence: sales.taxableSalesPence, limitPence: limit, actions: ["review_registration"] });
  } else if (profile.gst.scheme === "cash" || profile.gst.scheme === "annual") {
    // A business already in the scheme may stay until it passes the exit limit; the lower one is only for joining (gov.je).
    // ponytail: rolling 12 months for both; the annual scheme's exit test is a calendar year, so this warns on a near proxy.
    const limit = await penceRuleAt(profile.gst.scheme === "cash" ? "gst.cash_accounting_exit_limit" : "gst.annual_accounting_exit_limit", date);
    const level = levelOf(sales.taxableSalesPence, limit, ratio);
    if (level) warnings.push({ kind: "gst_scheme_limit", level, currentPence: sales.taxableSalesPence, limitPence: limit, actions: ["review_registration"], scheme: profile.gst.scheme });
  }

  if (profile.legalForm === "sole_trader") {
    const limit = await penceRuleAt("tax.accountant_guidance_turnover", date);
    if (sales.turnoverPence > limit) warnings.push({ kind: "accountant_guidance", level: "reached", currentPence: sales.turnoverPence, limitPence: limit, actions: ["continue", "export_handoff_pack"] });
  }

  if (profile.legalForm === "company" && isTrue(answers.retail_business)) {
    const limit = await penceRuleAt("tax.large_retailer_turnover", date);
    const level = levelOf(sales.turnoverPence, limit, ratio);
    if (level) warnings.push({ kind: "large_retailer", level, currentPence: sales.turnoverPence, limitPence: limit, actions: ["export_handoff_pack"] });
  }
  return warnings;
}
