import type { AuthIdentity } from "./auth-provider";
import {
  PlatformError,
  PLATFORM_ERROR_CODES,
  requirePlatformMember,
  type PlatformRepository,
} from "../platform/platform-service";
import type { OnboardingRepository } from "../tenancy/business-service";
import { listOwnBusinessRequests } from "../tenancy/own-business-requests";
import { listUserBusinesses } from "../tenancy/portfolio-service";

export type HomeDestination = "/portfolio" | "/onboarding" | `/business/${string}`;

export interface PostLoginDestinationDependencies {
  tenancyRepository: OnboardingRepository;
  platformRepository: PlatformRepository;
}

export async function resolvePostLoginDestination(
  identity: AuthIdentity,
  dependencies: PostLoginDestinationDependencies,
): Promise<"/admin" | HomeDestination> {
  try {
    await requirePlatformMember(
      identity,
      dependencies.tenancyRepository,
      dependencies.platformRepository,
    );
    return "/admin";
  } catch (error) {
    if (error instanceof PlatformError && error.code === PLATFORM_ERROR_CODES.PLATFORM_ACCESS_DENIED) {
      return businessDestination(identity, dependencies.tenancyRepository);
    }
    throw error;
  }
}

/** Where somebody's businesses are: the only one itself, the list when there is something to choose, and the start when there is none yet. */
export async function businessDestination(identity: AuthIdentity, tenancyRepository: OnboardingRepository): Promise<HomeDestination> {
  const businesses = await listUserBusinesses(identity, { tenancyRepository });
  if (businesses.length === 0) return "/onboarding";
  if (businesses.length > 1 || (await listOwnBusinessRequests(identity, tenancyRepository)).length > 0) return "/portfolio";
  return `/business/${businesses[0].id}`;
}
