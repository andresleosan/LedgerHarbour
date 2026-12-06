import { penceRuleAt } from "../rules";
import { isTrue, type Answers } from "./answers";
import { defaultProfile, type GstScheme, type LegalForm, type ProfileAt, type ProfileCode } from "./contract";

export const UNSUPPORTED_REASON_CODES = [
  "company_financial_services",
  "company_utilities_or_property",
  "large_retailer",
  "economic_substance",
  "group_structure",
  "public_company",
  "international_services_entity",
  "gst_partial_exemption",
  "non_sterling_account",
  "stock_costing_other",
  "outside_jersey",
  "not_jersey_resident",
] as const;
export type UnsupportedReasonCode = (typeof UNSUPPORTED_REASON_CODES)[number];

/** English wording of each reason, for documents and for screens that have no translation. */
export const UNSUPPORTED_REASON_TEXT: Record<UnsupportedReasonCode, string> = {
  company_financial_services: "A company in financial services is taxed at 10%, which the app does not prepare.",
  company_utilities_or_property: "A company in utilities, Jersey rent or property development is taxed at 20%, which the app does not prepare.",
  large_retailer: "A large corporate retailer is taxed at a higher rate, which the app does not prepare.",
  economic_substance: "A company with a relevant economic-substance activity needs specialist filings the app does not prepare.",
  group_structure: "Groups and consolidated accounts are not prepared by the app.",
  public_company: "Public companies and companies that need an auditor are not prepared by the app.",
  international_services_entity: "International services entities are not prepared by the app.",
  gst_partial_exemption: "GST partial exemption beyond the simple 5% test is not prepared by the app.",
  non_sterling_account: "Bank accounts in a currency other than sterling are not supported.",
  stock_costing_other: "Stock held under a costing method other than a year-end count is not supported.",
  outside_jersey: "Businesses outside Jersey are not supported.",
  not_jersey_resident: "A company that is not Jersey tax resident is not supported.",
};

export interface Decision {
  profile: ProfileAt;
  reasonCode: UnsupportedReasonCode | null;
}

function legalFormOf(value: string | undefined): LegalForm {
  return value === "company" || value === "partnership" ? value : "sole_trader";
}

/** The first reason the answers fall outside the supported businesses, or null. Company-only checks apply to companies. */
async function unsupportedReason(legalForm: LegalForm, answers: Answers, date: string): Promise<UnsupportedReasonCode | null> {
  if (isTrue(answers.outside_jersey)) return "outside_jersey";
  if (isTrue(answers.non_sterling_account)) return "non_sterling_account";
  if (isTrue(answers.stock_costing_other)) return "stock_costing_other";
  if (isTrue(answers.gst_partial_exemption)) return "gst_partial_exemption";
  if (isTrue(answers.group_structure)) return "group_structure";
  if (legalForm !== "company") return null;
  if (answers.jersey_resident === "false") return "not_jersey_resident";
  if (isTrue(answers.public_company)) return "public_company";
  if (isTrue(answers.international_services_entity)) return "international_services_entity";
  if (isTrue(answers.economic_substance)) return "economic_substance";
  if (answers.company_activity === "financial_services") return "company_financial_services";
  if (answers.company_activity === "utilities" || answers.company_activity === "jersey_rent_property") return "company_utilities_or_property";
  const retail = Number(answers.retail_turnover_pence ?? 0);
  if (retail > 0 && retail >= (await penceRuleAt("tax.large_retailer_turnover", date))) return "large_retailer";
  return null;
}

/** PRO-2: the profile the answers in force at `date` select. With no answers it is the default S1 profile. */
export async function decideProfile(answers: Answers, date: string, yearEnd: { month: number; day: number }): Promise<Decision> {
  const base = defaultProfile();
  const legalForm = legalFormOf(answers.legal_form);
  const registered = isTrue(answers.gst_registered);
  const scheme: GstScheme = (["invoice", "cash", "retail", "annual"] as const).find((value) => value === answers.gst_scheme) ?? "invoice";
  const reasonCode = await unsupportedReason(legalForm, answers, date);
  let code: ProfileCode;
  if (reasonCode) code = "unsupported";
  else if (legalForm === "partnership") code = "P";
  else if (legalForm === "company") code = registered ? "C2" : "C1";
  else code = registered ? "S2" : "S1";
  return {
    reasonCode,
    profile: {
      ...base,
      legalForm,
      code,
      unsupportedReason: reasonCode ? UNSUPPORTED_REASON_TEXT[reasonCode] : null,
      employer: isTrue(answers.employer),
      gst: {
        registered,
        scheme,
        frequency: answers.gst_frequency === "monthly" ? "monthly" : "quarterly",
        customsApproved: isTrue(answers.gst_customs_approved),
      },
      yearEnd,
    },
  };
}
