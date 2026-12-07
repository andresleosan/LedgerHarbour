import { decryptIdentifier, encryptIdentifier, maskIdentifier } from "../security/identifier-crypto";
import type { FinancialYear } from "../accounting/money-repository";
import type { OnboardingActor } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import type { FilingDeps } from "./deps";
import { can } from "../permissions/authorize";
import { INPUT_SCHEMAS, isInputKey } from "./input-schemas";
import { authorizeFiling } from "./pack";
import { FILING_ERROR_CODES, FilingError } from "./types";

const PREFIX = "filing:";

/**
 * What a pack needs from the owner and the books do not hold (a signing director, an industry code, benefits in kind) is
 * stored as an answer of the financial year, under a key of its own. No table is added for it.
 */
export async function readFilingInput<T>(deps: FilingDeps, businessId: BusinessId, yearId: string, key: string): Promise<T | null> {
  const stored = await deps.yearEnd.repository.getAnswer(businessId, yearId, `${PREFIX}${key}`);
  return stored && stored.answer !== null && stored.answer !== undefined ? (stored.answer as T) : null;
}

/**
 * Saves one input of a year. Needs `edit_finance`. The value must match the strict shape of its key; an identifier in it is
 * encrypted here, so no caller stores one in clear. Audited with the key only, never the value.
 */
export async function saveFilingInput(businessId: BusinessId, yearId: string, key: string, value: unknown, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<void> {
  const { actorId, deps } = await authorizeFiling(businessId, actor, "edit_finance", overrides);
  if (!isInputKey(key) || !(await deps.money.findYear(yearId, businessId))) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
  const parsed = INPUT_SCHEMAS[key].safeParse(value);
  if (!parsed.success) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST, { key });
  const stored = await readFilingInput<unknown>(deps, businessId, yearId, key);
  await deps.yearEnd.repository.saveAnswer({ businessId, financialYearId: yearId, questionKey: `${PREFIX}${key}`, answer: protectInput(key, parsed.data, stored), answeredBy: actorId });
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

/**
 * Every input saved for a year, by key. Needs `read_finance`. Identifiers come back masked, unless the caller holds
 * `read_payroll_identifiers`: then they are plain and the read is audited (kinds of input only, never a value).
 */
export async function listFilingInputs(businessId: BusinessId, yearId: string, actor: OnboardingActor, overrides: Partial<FilingDeps> = {}): Promise<Record<string, unknown>> {
  const { actorId, deps, membership } = await authorizeFiling(businessId, actor, "read_finance", overrides);
  if (!(await deps.money.findYear(yearId, businessId))) throw new FilingError(FILING_ERROR_CODES.NOT_FOUND);
  const found: Record<string, unknown> = {};
  for (const answer of await deps.yearEnd.repository.listAnswers(businessId, yearId)) {
    if (answer.questionKey.startsWith(PREFIX) && answer.answer !== null) found[answer.questionKey.slice(PREFIX.length)] = answer.answer;
  }
  const plain = can(membership.role, "read_payroll_identifiers");
  const shown = revealInputs(found, plain);
  if (plain && hasIdentifiers(found)) await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "filing_input_identifier_read", entityId: yearId, metadata: { keys: Object.keys(found).filter((key) => hasIdentifiers({ [key]: found[key] })) } });
  return shown;
}

interface OwnerRow { socialSecurityNumber?: unknown; [key: string]: unknown }

/** Whether a value is already an encrypted identifier of this system. */
function isCiphertext(value: string): boolean {
  try { decryptIdentifier(value); return true; } catch { return false; }
}

/**
 * SEC-3. The owners of the manpower return carry a Social Security number: it is stored encrypted. A number that is already
 * ciphertext is kept; one sent back masked keeps the stored number of the same row; anything else is encrypted as typed.
 */
function protectInput(key: string, value: unknown, stored: unknown): unknown {
  if (key !== "manpower_owners" || !Array.isArray(value)) return value;
  const before = Array.isArray(stored) ? (stored as OwnerRow[]).filter((row) => typeof row.socialSecurityNumber === "string" && isCiphertext(row.socialSecurityNumber)) : [];
  const maskedOf = (row: OwnerRow) => maskIdentifier(decryptIdentifier(row.socialSecurityNumber as string));
  const used = new Set<number>();
  return (value as OwnerRow[]).map((row) => {
    const typed = typeof row.socialSecurityNumber === "string" ? row.socialSecurityNumber.trim() : "";
    if (typed === "" || isCiphertext(typed)) return { ...row, socialSecurityNumber: typed };
    if (typed.includes("*")) {
      // A masked number is matched to the stored owner it was shown for, by the mask itself; a mask that fits none, or more than one, is refused.
      const candidates = before.map((owner, index) => ({ owner, index })).filter(({ owner, index }) => !used.has(index) && maskedOf(owner) === typed);
      if (candidates.length !== 1) throw new FilingError(FILING_ERROR_CODES.INVALID_REQUEST);
      used.add(candidates[0].index);
      return { ...row, socialSecurityNumber: candidates[0].owner.socialSecurityNumber };
    }
    return { ...row, socialSecurityNumber: encryptIdentifier(typed) };
  });
}

function hasIdentifiers(inputs: Record<string, unknown>): boolean {
  const owners = inputs.manpower_owners;
  return Array.isArray(owners) && (owners as OwnerRow[]).some((row) => typeof row.socialSecurityNumber === "string" && row.socialSecurityNumber !== "");
}

/** The identifiers of stored inputs as they are shown: in full or masked. Ciphertext never leaves. */
function revealInputs(inputs: Record<string, unknown>, plain: boolean): Record<string, unknown> {
  const owners = inputs.manpower_owners;
  if (!Array.isArray(owners)) return inputs;
  const rows = (owners as OwnerRow[]).map((row) => {
    let shown = "";
    try {
      const value = typeof row.socialSecurityNumber === "string" && row.socialSecurityNumber ? decryptIdentifier(row.socialSecurityNumber) : "";
      shown = plain ? value : maskIdentifier(value);
    } catch { shown = "***"; }
    return { ...row, socialSecurityNumber: shown };
  });
  return { ...inputs, manpower_owners: rows };
}
