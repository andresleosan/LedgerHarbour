import { askAhead } from "../../db/transaction-scope";
import { AuthorizationError, requireCapability } from "../permissions/authorize";
import type { Capability } from "../permissions/capabilities";
import { BusinessLifecycleError, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId, UserId } from "../tenancy/types";

export const LEDGER_SERVICE_ERROR_CODES = ["ACCESS_DENIED", "INSUFFICIENT_CAPABILITY", "INACTIVE_BUSINESS", "INVALID_REQUEST", "NOT_FOUND", "CONFLICT"] as const;
export type LedgerServiceErrorCode = (typeof LEDGER_SERVICE_ERROR_CODES)[number];

/** A refused request on the ledger screens and routes; posting errors stay `LedgerError`. */
export class LedgerServiceError extends Error {
  readonly name = "LedgerServiceError";
  constructor(readonly code: LedgerServiceErrorCode) {
    super(code);
  }
}

/** Who may do what: the actor must be an active member of an active business holding the capability. */
export async function requireLedgerCapability(
  businessId: BusinessId,
  actor: OnboardingActor,
  tenancy: OnboardingRepository,
  capability: Capability,
): Promise<UserId> {
  const actorId = await resolveOnboardingActor(tenancy, actor);
  const business = askAhead(() => requireBusinessOperational(tenancy, businessId));
  const membership = await createTenantContext(tenancy).getMembership(actorId, businessId);
  if (!membership || membership.status !== "active" || !membership.isActive) throw new LedgerServiceError("ACCESS_DENIED");
  try {
    await business();
  } catch (error) {
    if (error instanceof BusinessLifecycleError) throw new LedgerServiceError(error.code === "INACTIVE_BUSINESS" ? "INACTIVE_BUSINESS" : "ACCESS_DENIED");
    throw error;
  }
  try {
    requireCapability(membership, capability);
  } catch (error) {
    if (error instanceof AuthorizationError) throw new LedgerServiceError("INSUFFICIENT_CAPABILITY");
    throw error;
  }
  return actorId;
}
