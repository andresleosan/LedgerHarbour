import { resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "./business-service";

export interface OwnBusinessRequest {
  id: string;
  name: string;
  status: "pending" | "rejected";
}

/**
 * The business requests the visitor made that are still waiting or were turned down. An approved request
 * is a business with a membership and shows on the portfolio, so it is not listed here.
 * It reads every business and filters by creator, which is acceptable at this size; no repository method is added.
 */
export async function listOwnBusinessRequests(
  actor: OnboardingActor,
  tenancyRepository: OnboardingRepository,
): Promise<OwnBusinessRequest[]> {
  const userId = await resolveOnboardingActor(tenancyRepository, actor);
  const businesses = await tenancyRepository.listBusinesses();
  return businesses
    .filter((business) => business.createdBy === userId && (business.status === "pending" || business.status === "rejected"))
    .map((business) => ({ id: business.id, name: business.name, status: business.status as "pending" | "rejected" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
