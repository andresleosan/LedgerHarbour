import type { GstScheme, LegalForm } from "./contract";
import type { UnsupportedReasonCode } from "./decision";

/**
 * LH-094: the questions of "Set up your business", one per screen. Pure: which steps apply, what is wrong with each
 * answer and the one request that saves them. Only what decides a deadline or blocks a filing sheet is asked; the rest
 * stays in the business profile.
 */

/** The first rule rows. Nothing before this day has a deadline, and a GST scheme cannot be checked before it. */
export const RULES_FROM = "2026-01-01";

export const SETUP_STEPS = ["legalForm", "activity", "yearEnd", "gst", "gstLetter", "gstScheme", "gstFrequency", "employer", "employerFrom", "special", "numbers"] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

export const SETUP_ACTIVITIES = ["other", "retail", "financial_services", "utilities", "jersey_rent_property"] as const;
export type SetupActivity = (typeof SETUP_ACTIVITIES)[number];

/** The cases the app does not prepare, as asked: each one is the profile answer of the same name, but for the tax residence. */
export const SPECIAL_CASES = ["non_sterling_account", "outside_jersey", "stock_costing_other", "gst_partial_exemption", "not_jersey_resident", "group_structure", "public_company", "international_services_entity", "economic_substance"] as const;
export type SpecialCase = (typeof SPECIAL_CASES)[number];
const COMPANY_CASES: readonly SpecialCase[] = ["not_jersey_resident", "group_structure", "public_company", "international_services_entity", "economic_substance"];

type YesNo = "" | "yes" | "no";

export interface SetupDraft {
  legalForm: "" | LegalForm;
  activity: "" | SetupActivity;
  yearEnd: "" | "december" | "other";
  yearEndMonth: string;
  yearEndDay: string;
  gst: YesNo;
  gstFrom: string;
  gstScheme: "" | GstScheme;
  gstFrequency: "" | "quarterly" | "monthly";
  employer: YesNo;
  employerFrom: string;
  /** Null until answered; empty for "none of these". */
  special: SpecialCase[] | null;
}

/** Kept apart from the draft: these are never written to the device. */
export interface SetupNumbers { gstNumber: string; tin: string; employerReference: string }

export const EMPTY_DRAFT: SetupDraft = {
  legalForm: "", activity: "", yearEnd: "", yearEndMonth: "12", yearEndDay: "31", gst: "", gstFrom: "", gstScheme: "", gstFrequency: "", employer: "", employerFrom: "", special: null,
};
export const EMPTY_NUMBERS: SetupNumbers = { gstNumber: "", tin: "", employerReference: "" };

/** The steps of the path the answers so far have opened, in order. */
export function setupSteps(draft: SetupDraft): SetupStep[] {
  const company = draft.legalForm === "company";
  const gst = draft.gst === "yes";
  const applies: Partial<Record<SetupStep, boolean>> = {
    activity: company, yearEnd: company, gstLetter: gst, gstScheme: gst, gstFrequency: gst && draft.gstScheme !== "annual", employerFrom: draft.employer === "yes",
  };
  return SETUP_STEPS.filter((step) => applies[step] ?? true);
}

/** The cases worth asking this business about. */
export function specialCasesFor(draft: SetupDraft): SpecialCase[] {
  return SPECIAL_CASES.filter((key) => (key === "gst_partial_exemption" ? draft.gst === "yes" : !COMPANY_CASES.includes(key) || draft.legalForm === "company"));
}

/** The draft with some answers changed. "None of these" only covered the cases that were shown: when they change, it is asked again. */
export function withChanges(draft: SetupDraft, changes: Partial<SetupDraft>): SetupDraft {
  const next = { ...draft, ...changes };
  if (!("special" in changes) && specialCasesFor(next).join() !== specialCasesFor(draft).join()) next.special = null;
  return next;
}

/** Why the app cannot prepare this business's returns, or null. The server decides; this is what the owner is told while answering. */
export function unsupportedBy(draft: SetupDraft): UnsupportedReasonCode | null {
  if (draft.special?.length) return draft.special[0];
  if (draft.legalForm !== "company") return null;
  if (draft.activity === "financial_services") return "company_financial_services";
  return draft.activity === "utilities" || draft.activity === "jersey_rent_property" ? "company_utilities_or_property" : null;
}

/** The manpower return (no employees) needs the business reference; an employer or a partnership does not send one. */
export function needsBusinessReference(draft: SetupDraft): boolean {
  return draft.employer !== "yes" && draft.legalForm !== "partnership";
}

function sensibleDay(day: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== day) return false;
  // A registration or a first wage can be a few months ahead; further than a year is a slip of the finger.
  return day >= "2000-01-01" && time - Date.parse(`${today}T00:00:00Z`) <= 366 * 86_400_000;
}

export type SetupError = "choose" | "date" | "chooseSpecial";

/** What stops a step, by field; empty when the step is answered. */
export function setupErrors(step: SetupStep, draft: SetupDraft, today: string): Record<string, SetupError> {
  switch (step) {
    case "gstLetter": return sensibleDay(draft.gstFrom, today) ? {} : { gstFrom: "date" };
    case "employerFrom": return sensibleDay(draft.employerFrom, today) ? {} : { employerFrom: "date" };
    case "special": return draft.special === null ? { special: "chooseSpecial" } : {};
    case "numbers": return {};
    default: return draft[step] === "" ? { [step]: "choose" } : {};
  }
}

export function stepIsAnswered(step: SetupStep, draft: SetupDraft, today: string): boolean {
  return Object.keys(setupErrors(step, draft, today)).length === 0;
}

/** The first step still to answer, or null when the answers can be checked and saved. */
export function firstOpenStep(draft: SetupDraft, today: string): SetupStep | null {
  return setupSteps(draft).find((step) => !stepIsAnswered(step, draft, today)) ?? null;
}

export interface SetupRequest {
  answers: Array<{ key: string; value: string; effectiveFrom: string }>;
  yearEnd?: { month: number; day: number };
  identifiers: Partial<Record<keyof SetupNumbers, string>>;
}

/**
 * The one request that saves the answers. A deadline looks at the profile in force when its period ended, so a first
 * answer counts from the first rules (GST and wages from the day the owner gives): dated today, someone who answers in
 * January would lose December's return. A key that already had an answer changes from today instead, as in the profile.
 * `legal_form` goes last: it is what marks the business as set up, so a save that stops half way asks again.
 */
export function setupRequest(draft: SetupDraft, numbers: SetupNumbers, options: { today: string; answered: readonly string[] }): SetupRequest {
  const answers: SetupRequest["answers"] = [];
  const add = (key: string, value: string, from: string = RULES_FROM) => {
    answers.push({ key, value, effectiveFrom: options.answered.includes(key) ? options.today : from });
  };
  const company = draft.legalForm === "company";
  const gst = draft.gst === "yes";

  if (company) {
    add("company_activity", draft.activity === "retail" || draft.activity === "other" ? "none" : draft.activity);
    add("retail_business", String(draft.activity === "retail"));
  }
  add("gst_registered", String(gst), gst ? draft.gstFrom : RULES_FROM);
  if (gst) {
    const from = draft.gstFrom > RULES_FROM ? draft.gstFrom : RULES_FROM;
    add("gst_scheme", draft.gstScheme, from);
    if (draft.gstScheme !== "annual") add("gst_frequency", draft.gstFrequency, from);
  }
  add("employer", String(draft.employer === "yes"), draft.employer === "yes" ? draft.employerFrom : RULES_FROM);
  for (const key of specialCasesFor(draft)) {
    const applies = draft.special?.includes(key) ?? false;
    if (key === "not_jersey_resident") add("jersey_resident", String(!applies));
    else add(key, String(applies));
  }
  add("legal_form", draft.legalForm);

  const identifiers: SetupRequest["identifiers"] = {};
  const keep = (kind: keyof SetupNumbers) => { if (numbers[kind].trim() !== "") identifiers[kind] = numbers[kind].trim(); };
  keep("tin");
  if (gst) keep("gstNumber");
  if (needsBusinessReference(draft)) keep("employerReference");

  return {
    answers,
    ...(company ? { yearEnd: draft.yearEnd === "other" ? { month: Number(draft.yearEndMonth), day: Number(draft.yearEndDay) } : { month: 12, day: 31 } } : {}),
    identifiers,
  };
}
