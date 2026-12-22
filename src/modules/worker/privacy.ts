import { PROFILE_ERROR_CODES, ProfileError } from "../profile/errors";
import { actorCan, profileDependencies, requireProfileCapability, todayOf, type ProfileDependencies } from "../profile/dependencies";
import type { ProfileRepository, StoredFact } from "../profile/repository";
import type { BusinessId, UserId } from "../tenancy/types";
import { PRIVACY_MODES, type LineProposalInput, type PrivacyMode } from "./contract";

/**
 * LH-082: whether the local reader may ask an outside model about a doubtful line. A setting of each business, "local" by
 * default, kept as a dated fact of its profile (the same store and audit as its other answers). "hybrid" only counts when
 * the server allows it (READER_HYBRID_ALLOWED=true); the reader's PC still has the last word.
 */
export const READER_PRIVACY_KEY = "reader_privacy_mode";

export function hybridAllowed(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return env.READER_HYBRID_ALLOWED?.trim() === "true";
}

/** The business's choice in force on `date`: its latest fact on or before then; "local" when it has none. */
export function chosenPrivacyMode(facts: readonly Pick<StoredFact, "key" | "value" | "effectiveFrom" | "createdAt">[], date: string): PrivacyMode {
  const latest = facts
    .filter((fact) => fact.key === READER_PRIVACY_KEY && fact.effectiveFrom <= date)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom) || a.createdAt.localeCompare(b.createdAt))
    .at(-1);
  return latest?.value === "hybrid" ? "hybrid" : "local";
}

/** What the reader is told: the business's choice, and "local" whenever the server does not allow hybrid. */
export function readerPrivacyMode(chosen: PrivacyMode, env: Readonly<Record<string, string | undefined>> = process.env): PrivacyMode {
  return chosen === "hybrid" && hybridAllowed(env) ? "hybrid" : "local";
}

/** The mode a line proposal of this business goes out with. */
export async function businessReaderPrivacy(
  businessId: string,
  repository: Pick<ProfileRepository, "listFacts">,
  env: Readonly<Record<string, string | undefined>> = process.env,
  today: string = new Date().toISOString().slice(0, 10),
): Promise<PrivacyMode> {
  return readerPrivacyMode(chosenPrivacyMode(await repository.listFacts(businessId as BusinessId), today), env);
}

/**
 * A queued line proposal as it may be handed to the reader now. One queued as "hybrid" goes out as "local", without the
 * business's scope and private names, when the business or the server has gone back to local since, or that cannot be read.
 */
export async function withCurrentPrivacy(
  businessId: string,
  input: unknown,
  repository: Pick<ProfileRepository, "listFacts">,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<unknown> {
  const queued = input as Partial<LineProposalInput> | null;
  if (queued?.privacy !== "hybrid") return input;
  try {
    if (await businessReaderPrivacy(businessId, repository, env) === "hybrid") return input;
  } catch {
    // Not known: nothing may leave the reader's PC.
  }
  const local = { ...queued, privacy: "local" as const };
  delete local.scope;
  delete local.privateNames;
  return local;
}

export interface ReaderPrivacyView {
  /** What the business chose. */
  mode: PrivacyMode;
  /** What the reader is told now: "local" when the server does not allow hybrid. */
  effective: PrivacyMode;
  hybridAllowed: boolean;
  /** Whether this person may change it (whoever may change the business's settings). */
  canChange: boolean;
}

type Env = Readonly<Record<string, string | undefined>>;

async function viewOf(businessId: BusinessId, actorId: UserId, deps: ProfileDependencies, env: Env): Promise<ReaderPrivacyView> {
  const mode = chosenPrivacyMode(await deps.repository.listFacts(businessId), todayOf(deps));
  return { mode, effective: readerPrivacyMode(mode, env), hybridAllowed: hybridAllowed(env), canChange: await actorCan(businessId, actorId, deps.tenancy, "edit_finance") };
}

/** Any member may see it. */
export async function getReaderPrivacy(businessId: BusinessId, actorId: UserId, deps: ProfileDependencies = profileDependencies(), env: Env = process.env): Promise<ReaderPrivacyView> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "read_finance");
  return viewOf(businessId, actorId, deps, env);
}

/** Only who may change the business's settings; "hybrid" only when the server allows it. A change is audited, without content. */
export async function setReaderPrivacy(businessId: BusinessId, mode: unknown, actorId: UserId, deps: ProfileDependencies = profileDependencies(), env: Env = process.env): Promise<ReaderPrivacyView> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "edit_finance");
  if (!(PRIVACY_MODES as readonly unknown[]).includes(mode)) throw new ProfileError(PROFILE_ERROR_CODES.INVALID_ANSWER);
  if (mode === "hybrid" && !hybridAllowed(env)) throw new ProfileError(PROFILE_ERROR_CODES.INVALID_ANSWER);
  const today = todayOf(deps);
  const before = chosenPrivacyMode(await deps.repository.listFacts(businessId), today);
  if (before !== mode) {
    await deps.repository.saveFact({ businessId, key: READER_PRIVACY_KEY, value: mode as PrivacyMode, effectiveFrom: today, answeredBy: actorId });
    await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "profile_changed", entityId: businessId, metadata: { keys: [READER_PRIVACY_KEY], mode } });
  }
  return viewOf(businessId, actorId, deps, env);
}
