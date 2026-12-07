import type { FinancialYear } from "../accounting/money-repository";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { FilingDeps } from "./deps";
import { authorizeFiling } from "./pack";
import { FILING_ERROR_CODES, FilingError } from "./types";

const PREFIX = "filing:";
const KEY = /^[a-z][a-z0-9_]{0,60}$/;

/**
 * What a pack needs from the owner and the books do not hold (a signing director, an industry code, benefits in kind) is
 * stored as an answer of the financial year, under a key of its own. No table is added for it.
 */
export async function readFilingInput<T>(deps: FilingDeps, businessId: BusinessId, yearId: string, key: string): Promise<T | null> {
  const stored = await deps.yearEnd.repository.getAnswer(businessId, yearId, `${PREFIX}${key}`);
  return stored && stored.answer !== null && stored.answer !== undefined ? (stored.answer as T) : null;
}

/** Saves one input of a year. Needs `edit_finance`; audited with the key only, never the value. */
export async function saveFilingInput(businessId: BusinessId, yearId: string, key: string, value: unknown, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<void> {
  const { actorId, deps } = await authorizeFiling(businessId, actor, "edit_finance", overrides);
  if (!KEY.test(key) || value === undefined || !(await deps.money.findYear(yearId, businessId))) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  await deps.yearEnd.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: `${PREFIX}${key}`, answer: value, answeredBy: actorId });
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "filing_input_saved", entityId: yearId, metadata: { key } });
}

/** The financial year that holds a date, or null. */
export async function yearContaining(deps: FilingDeps, businessId: BusinessId, date: string): Promise<FinancialYear | null> {
  return (await deps.money.listYears(businessId)).find((year) => year.startDate <= date && date <= year.endDate) ?? null;
}

/** The financial year that ends in a calendar year (a pack's period key such as "2026"), or null. */
export async function yearEndingIn(deps: FilingDeps, businessId: BusinessId, calendarYear: string): Promise<FinancialYear | null> {
  return (await deps.money.listYears(businessId)).find((year) => year.endDate.startsWith(`${calendarYear}-`)) ?? null;
}

/** The inputs a pack kind reads, by key. A route saves only these. */
export const FILING_INPUT_KEYS = [
  "class2_contributions", "trading_details", "assessment", "partners",
  "company_accounts", "corporate_return", "benefits_in_kind", "manpower_owners", "annual_confirmation",
] as const;

/** Every input saved for a year, by key. Needs `read_finance`. */
export async function listFilingInputs(businessId: BusinessId, yearId: string, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<Record<string, unknown>> {
  const { deps } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  if (!(await deps.money.findYear(yearId, businessId))) throw new FilingError(FILING_ERROR_CODES.NOT_FOUND);
  const found: Record<string, unknown> = {};
  for (const answer of await deps.yearEnd.repository.listAnswers(businessId, yearId)) {
    if (answer.questionKey.startsWith(PREFIX) && answer.answer !== null) found[answer.questionKey.slice(PREFIX.length)] = answer.answer;
  }
  return found;
}
