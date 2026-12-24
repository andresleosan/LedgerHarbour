import { askAhead } from "../../db/transaction-scope";
import type { ChartReader, LedgerStore } from "../ledger/contract";
import type { EmailSender } from "../email/sender";
import { resolveEmailSender } from "../email/sender";
import { getPersistenceContext } from "../persistence/repository-factory";
import type { MoneyRepository } from "../accounting/money-repository";
import type { OnboardingRepository } from "../tenancy/business-service";
import { PROFILE_ERROR_CODES, ProfileError } from "./errors";
import type { ProfileRepository } from "./repository";
import { AuthorizationError, can, requireCapability } from "../permissions/authorize";
import type { Capability } from "../permissions/capabilities";
import { BusinessLifecycleError, LIFECYCLE_ERROR_CODES, requireBusinessOperational } from "../tenancy/business-lifecycle-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId, UserId } from "../tenancy/types";

export interface ProfileDependencies {
  repository: ProfileRepository;
  tenancy: OnboardingRepository;
  ledger: LedgerStore;
  chart: ChartReader;
  email: EmailSender;
  /** The financial years, when known: a business's first year start keeps earlier deadlines from showing as overdue. */
  money?: Pick<MoneyRepository, "listYears">;
  /** Today as an ISO date; the clock when absent. */
  today?: () => string;
}

/** The dependencies of the running persistence context. */
export function profileDependencies(): ProfileDependencies {
  const persistence = getPersistenceContext();
  return { repository: persistence.profileRepository, tenancy: persistence.tenancyRepository, ledger: persistence.ledgerStore, chart: persistence.chartReader, email: resolveEmailSender(), money: persistence.moneyRepository };
}

export function todayOf(deps: Pick<ProfileDependencies, "today">): string {
  return deps.today ? deps.today() : new Date().toISOString().slice(0, 10);
}

/** SEC-1: the actor must belong to the business and hold the capability before anything is read or written. */
export async function requireProfileCapability(businessId: BusinessId, actorId: UserId, tenancy: OnboardingRepository, capability: Capability): Promise<void> {
  try {
    const asked = askAhead(() => createTenantContext(tenancy).getMembership(actorId, businessId));
    await requireBusinessOperational(tenancy, businessId);
    const membership = await asked();
    requireCapability(membership!, capability);
  } catch (error) {
    if (error instanceof ProfileError) throw error;
    if (error instanceof BusinessLifecycleError && error.code === LIFECYCLE_ERROR_CODES.INACTIVE_BUSINESS) throw new ProfileError(PROFILE_ERROR_CODES.INACTIVE_BUSINESS);
    if (error instanceof AuthorizationError && error.code === "CAPABILITY_REQUIRED") throw new ProfileError(PROFILE_ERROR_CODES.INSUFFICIENT_CAPABILITY);
    throw new ProfileError(PROFILE_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  }
}

/** Whether the actor's active membership grants the capability; false for a non-member. */
export async function actorCan(businessId: BusinessId, actorId: UserId, tenancy: OnboardingRepository, capability: Capability): Promise<boolean> {
  const membership = await createTenantContext(tenancy).getMembership(actorId, businessId);
  return Boolean(membership && membership.isActive && membership.status === "active" && can(membership.role, capability));
}
