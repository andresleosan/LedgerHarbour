import { PROFILE_ERROR_CODES, ProfileError } from "../profile/errors";
import { actorCan, profileDependencies, requireProfileCapability, todayOf, type ProfileDependencies } from "../profile/dependencies";
import type { BusinessId, UserId } from "../tenancy/types";
import { AUTO_ACCEPT_MODES, READER_AUTO_ACCEPT_KEY, chosenAutoAccept, type AutoAcceptMode } from "./auto-accept";

/** LH-082 (AUT-4): the business's auto-accept as its settings screen reads and changes it. The rule itself is ./auto-accept.ts. */
export interface ReaderAutoAcceptView {
  mode: AutoAcceptMode;
  /** Whether this person may change it (whoever may change the business's settings). */
  canChange: boolean;
}

async function viewOf(businessId: BusinessId, actorId: UserId, deps: ProfileDependencies): Promise<ReaderAutoAcceptView> {
  return { mode: chosenAutoAccept(await deps.repository.listFacts(businessId), todayOf(deps)), canChange: await actorCan(businessId, actorId, deps.tenancy, "edit_finance") };
}

/** Any member may see it. */
export async function getReaderAutoAccept(businessId: BusinessId, actorId: UserId, deps: ProfileDependencies = profileDependencies()): Promise<ReaderAutoAcceptView> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "read_finance");
  return viewOf(businessId, actorId, deps);
}

/** Only who may change the business's settings. A change is audited, without content. */
export async function setReaderAutoAccept(businessId: BusinessId, mode: unknown, actorId: UserId, deps: ProfileDependencies = profileDependencies()): Promise<ReaderAutoAcceptView> {
  await requireProfileCapability(businessId, actorId, deps.tenancy, "edit_finance");
  if (!(AUTO_ACCEPT_MODES as readonly unknown[]).includes(mode)) throw new ProfileError(PROFILE_ERROR_CODES.INVALID_ANSWER);
  const today = todayOf(deps);
  const before = chosenAutoAccept(await deps.repository.listFacts(businessId), today);
  if (before !== mode) {
    await deps.repository.saveFact({ businessId, key: READER_AUTO_ACCEPT_KEY, value: mode as AutoAcceptMode, effectiveFrom: today, answeredBy: actorId });
    await deps.tenancy.appendAuditEvent({ businessId, actorId, type: "profile_changed", entityId: businessId, metadata: { keys: [READER_AUTO_ACCEPT_KEY], mode } });
  }
  return viewOf(businessId, actorId, deps);
}
