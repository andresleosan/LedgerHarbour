import { decryptIdentifier, encryptIdentifier, maskIdentifier } from "../security/identifier-crypto";
import type { BusinessId, UserId } from "../tenancy/types";
import { invalidAnswer, isAnswerKey, type Answers } from "./answers";
import type { GstScheme, LegalForm, ProfileAt } from "./contract";
import { validateGstSchemeChange } from "./gst-scheme";
import { annualConfirmationWindow } from "./obligations";
import { generateObligations, isObligationKind, OBLIGATION_KINDS, type GeneratorContext } from "./obligations";
import { actorCan, type ProfileDependencies, profileDependencies, requireProfileCapability, todayOf } from "./dependencies";
import { decideFromState, loadProfileState, answersFromState, yearEndFromState, type ProfileState } from "./reader";
import { PROFILE_ERROR_CODES, ProfileError } from "./errors";
import { IDENTIFIER_KINDS, noIdentifiers, PERIOD_STATUSES, type IdentifierKind, type PeriodChanges, type PeriodStatus, type StoredPeriod } from "./repository";
import type { UnsupportedReasonCode } from "./decision";
import { addMonthsClamped, parts } from "./dates";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_RANK = new Map(PERIOD_STATUSES.map((status, index) => [status, index]));

export interface ObligationPeriodView extends StoredPeriod {
  authority: string;
  /** Annual confirmation only: the registry's fee for the year, in pence. */
  feePence: number | null;
}

export interface ProfileView {
  businessId: BusinessId;
  date: string;
  profile: ProfileAt;
  unsupportedReasonCode: UnsupportedReasonCode | null;
  answers: Answers;
  facts: Array<{ key: string; value: string; effectiveFrom: string; answeredBy: string | null }>;
  /** Every identifier masked: the plain value never leaves the server. */
  identifiers: Record<IdentifierKind, string | null>;
}

export interface SaveAnswersInput {
  answers?: Array<{ key: string; value: string; effectiveFrom: string }>;
  yearEnd?: { month: number; day: number };
  /** A string stores it (encrypted), null clears it. */
  identifiers?: Partial<Record<IdentifierKind, string | null>>;
}

function invalid(code: "INVALID_ANSWER" | "INVALID_REQUEST" = "INVALID_REQUEST"): never {
  throw new ProfileError(PROFILE_ERROR_CODES[code]);
}

const RANGE_FLOOR = "2000-01-01";
const RANGE_CEILING = "2100-12-31";
const RANGE_MAX_MONTHS = 36;

/** Within 2000 to 2100 and at most three years wide: also bounds what a read writes to the repository. */
function assertReadableRange(range: { from: string; to: string }): void {
  const validDate = (value: string) => ISO_DATE.test(value) && !Number.isNaN(Date.parse(value));
  if (!validDate(range.from) || !validDate(range.to) || range.to < range.from || range.from < RANGE_FLOOR || range.to > RANGE_CEILING || range.to > addMonthsClamped(range.from, RANGE_MAX_MONTHS)) {
    throw new ProfileError(PROFILE_ERROR_CODES.INVALID_RANGE);
  }
}

function maskedIdentifiers(ciphertexts: Record<IdentifierKind, string | null>): Record<IdentifierKind, string | null> {
  const result = noIdentifiers();
  for (const kind of IDENTIFIER_KINDS) {
    const stored = ciphertexts[kind];
    result[kind] = stored ? maskIdentifier(decryptIdentifier(stored)) : null;
  }
  return result;
}

function toView(businessId: BusinessId, date: string, state: ProfileState, decision: Awaited<ReturnType<typeof decideFromState>>): ProfileView {
  return {
    businessId,
    date,
    profile: decision.profile,
    unsupportedReasonCode: decision.reasonCode,
    answers: answersFromState(state, date),
    facts: state.facts.filter((fact) => isAnswerKey(fact.key)).map((fact) => ({ key: fact.key, value: fact.value, effectiveFrom: fact.effectiveFrom, answeredBy: fact.answeredBy })),
    identifiers: maskedIdentifiers(state.stored?.identifiers ?? noIdentifiers()),
  };
}

/** PRO-1 and PRO-6, read side: the answers, the profile they select and the masked identifiers. */
export async function getProfileView(businessId: BusinessId, actorId: UserId, date: string, deps: ProfileDependencies = profileDependencies()): Promise<ProfileView> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "read_finance");
  const state = await loadProfileState(deps.repository, businessId);
  return toView(businessId, date, state, await decideFromState(state, date));
}

export interface SetupState {
  /** The owner has said what kind of business it is. Until then the default profile is only an assumption. */
  done: boolean;
  /** The keys that already have an answer. */
  answered: string[];
  /** Every legal form the business has had: the sheets of a past one can still be needed. Empty until it is said. */
  legalForms: LegalForm[];
  /** Whether the app knows this business's deadlines: an empty calendar means "nothing due" only when it is "known". */
  dates: "known" | "partnership" | "unsupported";
}

/** LH-094: whether "Set up your business" is still to be done. */
export async function getSetupState(businessId: BusinessId, actorId: UserId, deps: Pick<ProfileDependencies, "repository" | "tenancy" | "today"> = profileDependencies()): Promise<SetupState> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "read_finance");
  const state = await loadProfileState(deps.repository, businessId);
  const { code } = (await decideFromState(state, todayOf(deps))).profile;
  const answered = [...new Set(state.facts.map((fact) => fact.key))];
  const legalForms = [...new Set(state.facts.filter((fact) => fact.key === "legal_form").map((fact) => fact.value as LegalForm))];
  return { done: legalForms.length > 0, answered, legalForms, dates: code === "unsupported" ? "unsupported" : code === "P" ? "partnership" : "known" };
}

/**
 * PRO-1 and PRO-6, write side. Each answer carries its effective date and who gave it; an identifier is stored
 * as ciphertext. Every change is audited without the identifier values.
 */
export async function saveProfileAnswers(businessId: BusinessId, input: SaveAnswersInput, actorId: UserId, deps: ProfileDependencies = profileDependencies()): Promise<ProfileView> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "edit_finance");
  for (const answer of input.answers ?? []) {
    if (!isAnswerKey(answer.key) || typeof answer.value !== "string" || !ISO_DATE.test(answer.effectiveFrom) || Number.isNaN(Date.parse(answer.effectiveFrom))) invalid("INVALID_ANSWER");
    if (invalidAnswer(answer.key, answer.value)) invalid("INVALID_ANSWER");
  }
  if (input.yearEnd) {
    const { month, day } = input.yearEnd;
    if (!Number.isInteger(month) || !Number.isInteger(day) || month < 1 || month > 12 || day < 1 || day > 31) invalid("INVALID_ANSWER");
  }
  for (const [kind, value] of Object.entries(input.identifiers ?? {})) {
    if (!(IDENTIFIER_KINDS as readonly string[]).includes(kind) || (value !== null && (typeof value !== "string" || value.trim().length < 1 || value.length > 100))) invalid("INVALID_ANSWER");
  }

  for (const answer of input.answers ?? []) {
    if (answer.key === "gst_scheme") await validateGstSchemeChange({ businessId, scheme: answer.value as GstScheme, effectiveFrom: answer.effectiveFrom }, deps);
  }

  const before = await loadProfileState(deps.repository, businessId);
  const changedKeys: string[] = [];
  for (const answer of input.answers ?? []) {
    await deps.repository.saveFact({ businessId, key: answer.key, value: answer.value, effectiveFrom: answer.effectiveFrom, answeredBy: actorId });
    changedKeys.push(answer.key);
  }

  const today = todayOf(deps);
  const now = await loadProfileState(deps.repository, businessId);
  const identifiers = { ...(before.stored?.identifiers ?? noIdentifiers()) };
  const changedIdentifiers: string[] = [];
  for (const kind of IDENTIFIER_KINDS) {
    const value = input.identifiers?.[kind];
    if (value === undefined) continue;
    identifiers[kind] = value === null ? null : encryptIdentifier(value.trim());
    changedIdentifiers.push(kind);
  }
  const yearEnd = input.yearEnd ?? yearEndFromState(before);
  const legalForm = answersFromState(now, "9999-12-31").legal_form;
  const nextLegalForm = legalForm === "company" || legalForm === "partnership" ? legalForm : "sole_trader";
  if (changedKeys.length > 0 || changedIdentifiers.length > 0 || input.yearEnd || !before.stored) {
    await deps.repository.saveProfile({ businessId, legalForm: nextLegalForm, yearEnd, identifiers, updatedAt: new Date().toISOString() });
  }

  if (changedKeys.length > 0 || input.yearEnd) {
    await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "profile_changed", entityId: businessId, metadata: { keys: changedKeys, ...(input.yearEnd ? { yearEnd: input.yearEnd } : {}) } });
  }
  if (changedIdentifiers.length > 0) {
    await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "identifier_changed", entityId: businessId, metadata: { kinds: changedIdentifiers } });
  }
  const state = await loadProfileState(deps.repository, businessId);
  return toView(businessId, today, state, await decideFromState(state, today));
}

export interface IdentifierRead {
  /** True only when the actor holds `read_payroll_identifiers` (the owner level): `values` are then the plain identifiers. */
  plain: boolean;
  values: Record<IdentifierKind, string | null>;
}

/**
 * For a filing pack that prints an identifier. Plain values go only to an actor with `read_payroll_identifiers`,
 * the strictest existing capability, and every such read is audited (kinds only, never values). Anyone else with
 * read access gets the masked form. Never part of an API response.
 */
export async function readIdentifiers(businessId: BusinessId, actorId: UserId, deps: ProfileDependencies = profileDependencies()): Promise<IdentifierRead> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "read_finance");
  const stored = (await deps.repository.findProfile(businessId))?.identifiers ?? noIdentifiers();
  if (!(await actorCan(businessId, actorId, deps.tenancy, "read_payroll_identifiers"))) return { plain: false, values: maskedIdentifiers(stored) };
  const plain = noIdentifiers();
  for (const kind of IDENTIFIER_KINDS) plain[kind] = stored[kind] ? decryptIdentifier(stored[kind]!) : null;
  await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "identifier_read", entityId: businessId, metadata: { kinds: IDENTIFIER_KINDS.filter((kind) => plain[kind] !== null) } });
  return { plain: true, values: plain };
}

async function extrasFor(period: StoredPeriod): Promise<ObligationPeriodView> {
  const authority = isObligationKind(period.kind) ? OBLIGATION_KINDS[period.kind].authority : "revenue_jersey";
  let feePence: number | null = null;
  if (period.kind === "annual_confirmation") feePence = (await annualConfirmationWindow(parts(period.periodStart ?? period.dueDate).year)).feePence;
  return { ...period, authority, feePence };
}

function generatorContext(state: ProfileState): GeneratorContext {
  return {
    profileAt: async (date) => (await decideFromState(state, date)).profile,
    answersAt: (date) => answersFromState(state, date),
    yearEnd: yearEndFromState(state),
  };
}

/**
 * PRO-3 and PRO-4: the obligations of the business with their due dates in `range`, in date order, each with its status.
 * Stored on first sight, so a period keeps its status, filed and paid dates; one the profile no longer produces is hidden
 * until something has happened to it. Callers authorize the actor first.
 */
export async function listObligationPeriods(businessId: BusinessId, range: { from: string; to: string }, deps: Pick<ProfileDependencies, "repository"> = profileDependencies()): Promise<ObligationPeriodView[]> {
  assertReadableRange(range);
  const state = await loadProfileState(deps.repository, businessId);
  const specs = await generateObligations(range, generatorContext(state));
  await deps.repository.syncPeriods(businessId, specs);
  const produced = new Set(specs.map((spec) => `${spec.kind}:${spec.periodKey}`));
  const stored = await deps.repository.listPeriods(businessId, range);
  const visible = stored.filter((period) => produced.has(`${period.kind}:${period.periodKey}`) || period.status !== "not_started");
  return Promise.all(visible.map(extrasFor));
}

export interface StatusMeta {
  actorId: UserId;
  filedOn?: string;
  filedReference?: string | null;
  filedDocumentId?: string | null;
  paidOn?: string;
  paidReference?: string | null;
  paidDocumentId?: string | null;
}

const APPROVED_RANK = STATUS_RANK.get("approved")!;

/**
 * Transition table. Approving needs `approve_filing`. Filed and paid need the period approved first, unless the actor
 * holds `approve_filing`. Going back from approved, filed or paid needs `approve_filing`. A `filed` record on a period
 * already `paid` is not a step back: the period stays paid.
 */
function assertTransition(from: PeriodStatus, to: PeriodStatus, holdsApproval: boolean): void {
  const fromRank = STATUS_RANK.get(from)!;
  const toRank = STATUS_RANK.get(to)!;
  if (to === "approved" && !holdsApproval) throw new ProfileError(PROFILE_ERROR_CODES.INSUFFICIENT_CAPABILITY);
  if ((to === "filed" || to === "paid") && fromRank < APPROVED_RANK && !holdsApproval) throw new ProfileError(PROFILE_ERROR_CODES.INVALID_TRANSITION);
  const stepsBack = toRank < fromRank && !(to === "filed" && from === "paid");
  if (stepsBack && fromRank >= APPROVED_RANK && !holdsApproval) throw new ProfileError(PROFILE_ERROR_CODES.INVALID_TRANSITION);
}

/**
 * PRO-4: moves one period to a status. Filed and paid are separate: `filed` records the filing date, reference and
 * document, `paid` records the payment ones, and neither erases the other. A period already `paid` stays `paid`
 * when it is then marked `filed`. Audited. Callers authorize the actor first (approving needs `approve_filing`).
 */
export async function setObligationStatus(
  businessId: BusinessId,
  obligationKind: string,
  periodKey: string,
  status: PeriodStatus,
  meta: StatusMeta,
  deps: Pick<ProfileDependencies, "repository" | "tenancy" | "today"> = profileDependencies(),
): Promise<ObligationPeriodView> {
  if (!STATUS_RANK.has(status)) invalid();
  for (const date of [meta.filedOn, meta.paidOn]) if (date !== undefined && (!ISO_DATE.test(date) || Number.isNaN(Date.parse(date)))) invalid();
  const period = await deps.repository.findPeriod(businessId, obligationKind, periodKey);
  if (!period) throw new ProfileError(PROFILE_ERROR_CODES.PERIOD_NOT_FOUND);
  const holdsApproval = await actorCan(businessId, meta.actorId, deps.tenancy, "approve_filing");
  assertTransition(period.status, status, holdsApproval);
  const today = todayOf(deps);
  const changes: PeriodChanges = { status };
  if (status === "approved") changes.approvedAt = new Date().toISOString();
  if (status === "filed") {
    changes.filedOn = meta.filedOn ?? today;
    if (meta.filedReference !== undefined) changes.filedReference = meta.filedReference;
    if (meta.filedDocumentId !== undefined) changes.filedDocumentId = meta.filedDocumentId;
    if (period.status === "paid") changes.status = "paid";
  }
  if (status === "paid") {
    changes.paidOn = meta.paidOn ?? today;
    if (meta.paidReference !== undefined) changes.paidReference = meta.paidReference;
    if (meta.paidDocumentId !== undefined) changes.paidDocumentId = meta.paidDocumentId;
  }
  const updated = await deps.repository.updatePeriod(businessId, period.id, changes);
  await deps.tenancy.appendAuditEvent({ businessId, actorId: meta.actorId, type: "obligation_status_changed", entityId: period.id, metadata: { kind: obligationKind, periodKey, from: period.status, to: updated.status } });
  return extrasFor(updated);
}

/** The route-facing form: checks the capability the target status needs, then moves the period. */
export async function changeObligationStatus(businessId: BusinessId, obligationKind: string, periodKey: string, status: PeriodStatus, meta: StatusMeta, deps: ProfileDependencies = profileDependencies()): Promise<ObligationPeriodView> {
  await requireProfileCapability(businessId, meta.actorId, deps.tenancy, status === "approved" ? "approve_filing" : "edit_finance");
  return setObligationStatus(businessId, obligationKind, periodKey, status, meta, deps);
}

/**
 * The first day a deadline can apply to the business: the later of the day it was activated and the start of its first
 * financial year. Null when neither is known.
 */
async function firstApplicableDay(businessId: BusinessId, deps: Pick<ProfileDependencies, "tenancy" | "money">): Promise<string | null> {
  const activated = (await deps.tenancy.findBusiness(businessId))?.activatedAt?.slice(0, 10) ?? null;
  const starts = deps.money ? (await deps.money.listYears(businessId)).map((year) => year.startDate).sort() : [];
  const days = [activated, starts[0] ?? null].filter((day): day is string => day !== null);
  return days.length === 0 ? null : days.sort().at(-1)!;
}

/**
 * What the owner sees: a deadline that fell due before the business existed, or before its first financial year began, was
 * never theirs, so it is not listed unless something has already been recorded against it.
 */
export async function listObligationPeriodsFor(businessId: BusinessId, actorId: UserId, range: { from: string; to: string }, deps: ProfileDependencies = profileDependencies()): Promise<ObligationPeriodView[]> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "read_finance");
  const periods = await listObligationPeriods(businessId, range, deps);
  const first = await firstApplicableDay(businessId, deps);
  return first === null ? periods : periods.filter((period) => period.dueDate >= first || period.status !== "not_started");
}

