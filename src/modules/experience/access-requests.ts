import { getCurrentIdentity } from "../auth/session";
import { getPersistenceContext } from "../persistence/repository-factory";
import { createOnboardingServices } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";

/** How many people wait to be let into the business; 0 for whoever cannot decide it. Server only. */
export async function pendingAccessRequests(businessId: string): Promise<number> {
  try {
    const identity = await getCurrentIdentity();
    if (!identity) return 0;
    const requests = await createOnboardingServices(getPersistenceContext().tenancyRepository).listJoinRequests(businessId as BusinessId, identity);
    return requests.filter((request) => request.status === "pending").length;
  } catch {
    return 0;
  }
}
