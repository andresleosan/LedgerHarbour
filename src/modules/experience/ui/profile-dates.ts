import { RULES_FROM } from "../../profile/setup";

export interface DatedFact { key: string; value: string; effectiveFrom: string }

/** Its date decides which returns exist, so the owner gives it. */
export const ASKED_DATE: ReadonlySet<string> = new Set(["gst_registered", "employer", "legal_form"]);
const GST_PERIOD_KEYS: ReadonlySet<string> = new Set(["gst_scheme", "gst_frequency"]);
const CASES: ReadonlySet<string> = new Set(["non_sterling_account", "outside_jersey", "stock_costing_other", "gst_partial_exemption", "group_structure", "public_company", "international_services_entity", "economic_substance"]);

const ownFacts = (facts: readonly DatedFact[], key: string) => facts.filter((fact) => fact.key === key).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

/** The answer the page shows: the one in force today or, if there is none yet, the first one to come. */
export function shownFact(facts: readonly DatedFact[], key: string, today: string): DatedFact | null {
  const own = ownFacts(facts, key);
  return own.filter((fact) => fact.effectiveFrom <= today).at(-1) ?? own[0] ?? null;
}

/** Since when the shown answer has held without a break. */
export function heldSince(facts: readonly DatedFact[], key: string, today: string): string | null {
  const shown = shownFact(facts, key, today);
  if (!shown) return null;
  let since = shown.effectiveFrom;
  for (const fact of ownFacts(facts, key).filter((item) => item.effectiveFrom < shown.effectiveFrom).reverse()) {
    if (fact.value !== shown.value) break;
    since = fact.effectiveFrom;
  }
  return since;
}

/** The next answer already saved for a later day, when it differs from the shown one. */
export function plannedFact(facts: readonly DatedFact[], key: string, today: string): DatedFact | null {
  const shown = shownFact(facts, key, today);
  return ownFacts(facts, key).find((fact) => shown !== null && fact.effectiveFrom > today && fact.effectiveFrom > shown.effectiveFrom && fact.value !== shown.value) ?? null;
}

/** An answer that makes the app stop preparing returns: dated back, it would hide what is already due. */
function stopsReturns(key: string, value: string): boolean {
  if (CASES.has(key)) return value === "true";
  if (key === "jersey_resident") return value === "false";
  if (key === "company_activity") return value !== "none";
  return key === "retail_turnover_pence";
}

/** GST changes with a whole period: the year for annual accounting, the calendar quarter for the rest. */
function nextGstStart(values: readonly string[], today: string): string {
  const year = Number(today.slice(0, 4));
  const months = values.includes("annual") ? ["01"] : ["01", "04", "07", "10"];
  return months.map((month) => `${year}-${month}-01`).find((day) => day >= today) ?? `${year + 1}-01-01`;
}

/** The date to propose for an answer; "" when only the owner knows it. `gstSince`: when the GST registration on screen begins. */
export function proposedDate(key: string, value: string, facts: readonly DatedFact[], today: string, gstSince: string): string {
  const shown = shownFact(facts, key, today);
  if (ASKED_DATE.has(key)) {
    if (!shown) return key === "legal_form" || value === "false" ? RULES_FROM : "";
    return shown.value === value ? heldSince(facts, key, today)! : "";
  }
  if (!shown) {
    if (GST_PERIOD_KEYS.has(key)) return gstSince > RULES_FROM ? gstSince : RULES_FROM;
    return stopsReturns(key, value) ? today : RULES_FROM;
  }
  if (shown.effectiveFrom > today) return shown.effectiveFrom;
  return GST_PERIOD_KEYS.has(key) ? nextGstStart([shown.value, value], today) : today;
}

/**
 * What to send so that, from `since` on, the answer is `value`. A later answer would win over an earlier date, so the ones up to
 * today take the new value too; one saved for a day still to come is left alone. A registration that began later than was said is
 * "false" until then.
 */
export function datedAnswers(key: string, value: string, since: string, facts: readonly DatedFact[], today: string): DatedFact[] {
  const shown = shownFact(facts, key, today);
  const until = shown && shown.effectiveFrom > today ? shown.effectiveFrom : today;
  const start = heldSince(facts, key, today);
  const own = ownFacts(facts, key);
  const before = shown && start && shown.value === value && value === "true" && ASKED_DATE.has(key)
    ? own.filter((fact) => fact.effectiveFrom >= start && fact.effectiveFrom < since).map((fact) => ({ key, value: "false", effectiveFrom: fact.effectiveFrom })) : [];
  const after = own.filter((fact) => fact.effectiveFrom > since && fact.effectiveFrom <= until && fact.value !== value).map((fact) => ({ key, value, effectiveFrom: fact.effectiveFrom }));
  return [...before, { key, value, effectiveFrom: since }, ...after];
}

/** A registration dated earlier than its scheme and frequency takes them with it; without them those periods would read as quarterly invoices. */
export function gstDetailsFrom(since: string, facts: readonly DatedFact[]): DatedFact[] {
  const from = since > RULES_FROM ? since : RULES_FROM;
  return [...GST_PERIOD_KEYS].flatMap((key) => { const first = ownFacts(facts, key)[0]; return first && first.effectiveFrom > from ? [{ key, value: first.value, effectiveFrom: from }] : []; });
}

/** Between 2000 and a year from now, as in the setup. */
export function sensibleDate(day: string, today: string): boolean {
  const time = Date.parse(`${day}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(time) && day >= "2000-01-01" && time - Date.parse(`${today}T00:00:00Z`) <= 366 * 86_400_000;
}
