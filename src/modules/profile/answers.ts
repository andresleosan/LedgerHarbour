/** Dated answers (PRO-1): the answer in force at a date is the latest fact of its key with `effectiveFrom <= date`. */

export const BOOLEAN_ANSWERS = [
  "gst_registered",
  "gst_customs_approved",
  "employer",
  "business_licence",
  "jersey_resident",
  "economic_substance",
  "large_shareholders",
  "stock_held",
  "vehicles",
  "home_use",
  "retail_business",
  "non_sterling_account",
  "group_structure",
  "public_company",
  "international_services_entity",
  "stock_costing_other",
  "outside_jersey",
  "gst_partial_exemption",
] as const;

export const TEXT_ANSWERS = [
  "legal_form",
  "trading_name",
  "start_date",
  "incorporation_date",
  "gst_scheme",
  "gst_frequency",
  "company_activity",
  "takings_methods",
  "retail_turnover_pence",
  "reminder_lead_days",
  "business_name_renewal_date",
  "business_licence_renewal_date",
] as const;

export const ANSWER_KEYS = [...BOOLEAN_ANSWERS, ...TEXT_ANSWERS] as const;
export type AnswerKey = (typeof ANSWER_KEYS)[number];
export type Answers = Partial<Record<AnswerKey, string>>;

export const COMPANY_ACTIVITIES = ["none", "financial_services", "utilities", "jersey_rent_property"] as const;
export const TAKINGS_METHODS = ["bank_transfer", "card_terminal", "cash", "online"] as const;

export interface AnswerFact {
  key: string;
  value: string;
  effectiveFrom: string;
}

export function isAnswerKey(key: string): key is AnswerKey {
  return (ANSWER_KEYS as readonly string[]).includes(key);
}

/** The latest fact of each key on or before `date`. Unknown keys are ignored. */
export function answersAt(facts: readonly AnswerFact[], date: string): Answers {
  const chosen = new Map<AnswerKey, AnswerFact>();
  for (const fact of facts) {
    if (!isAnswerKey(fact.key) || fact.effectiveFrom > date) continue;
    const current = chosen.get(fact.key);
    if (!current || fact.effectiveFrom > current.effectiveFrom) chosen.set(fact.key, fact);
  }
  const answers: Answers = {};
  for (const [key, fact] of chosen) answers[key] = fact.value;
  return answers;
}

export function isTrue(value: string | undefined): boolean {
  return value === "true";
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Returns an error code for a value the key cannot hold, or null when it is fine. */
export function invalidAnswer(key: AnswerKey, value: string): "INVALID_ANSWER" | null {
  if ((BOOLEAN_ANSWERS as readonly string[]).includes(key)) return value === "true" || value === "false" ? null : "INVALID_ANSWER";
  switch (key) {
    case "legal_form": return ["sole_trader", "company", "partnership"].includes(value) ? null : "INVALID_ANSWER";
    case "gst_scheme": return ["invoice", "cash", "retail", "annual"].includes(value) ? null : "INVALID_ANSWER";
    case "gst_frequency": return ["quarterly", "monthly"].includes(value) ? null : "INVALID_ANSWER";
    case "company_activity": return (COMPANY_ACTIVITIES as readonly string[]).includes(value) ? null : "INVALID_ANSWER";
    case "start_date":
    case "incorporation_date":
    case "business_name_renewal_date":
    case "business_licence_renewal_date":
      return ISO_DATE.test(value) && !Number.isNaN(Date.parse(value)) ? null : "INVALID_ANSWER";
    case "retail_turnover_pence": return /^\d{1,14}$/.test(value) ? null : "INVALID_ANSWER";
    case "reminder_lead_days": return /^\d{1,3}(,\d{1,3}){0,5}$/.test(value) ? null : "INVALID_ANSWER";
    case "takings_methods": return value.split(",").every((part) => (TAKINGS_METHODS as readonly string[]).includes(part)) ? null : "INVALID_ANSWER";
    case "trading_name": return value.trim().length >= 1 && value.length <= 200 ? null : "INVALID_ANSWER";
    default: return null;
  }
}
