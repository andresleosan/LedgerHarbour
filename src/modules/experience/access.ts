import { askAhead } from "../../db/transaction-scope";
import { AuthorizationError, requireCapability } from "../permissions/authorize";
import type { Capability } from "../permissions/capabilities";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import type { OnboardingRepository } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId, Membership, UserId } from "../tenancy/types";
import { EXPERIENCE_ERROR_CODES, ExperienceError } from "./errors";

/** SEC-1: the actor must belong to the business and hold the capability before anything is read or written. */
export async function requireAccess(businessId: BusinessId, actorId: UserId, tenancy: OnboardingRepository, capability: Capability): Promise<Membership> {
  try {
    // Asked for together; the business's own state is still what is refused first.
    const asked = askAhead(() => createTenantContext(tenancy).getMembership(actorId, businessId));
    await requireBusinessOperational(tenancy, businessId);
    const membership = await asked();
    requireCapability(membership!, capability);
    return membership!;
  } catch (error) {
    if (error instanceof BusinessLifecycleError && error.code === LIFECYCLE_ERROR_CODES.INACTIVE_BUSINESS) throw new ExperienceError(EXPERIENCE_ERROR_CODES.INACTIVE_BUSINESS);
    if (error instanceof AuthorizationError && error.code === "CAPABILITY_REQUIRED") throw new ExperienceError(EXPERIENCE_ERROR_CODES.INSUFFICIENT_CAPABILITY);
    throw new ExperienceError(EXPERIENCE_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  }
}
