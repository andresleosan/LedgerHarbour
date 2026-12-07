import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { resolveOnboardingActor } from "../../../../../modules/tenancy/business-service";
import { createTenantContext } from "../../../../../modules/tenancy/tenant-context";
import type { BusinessId } from "../../../../../modules/tenancy/types";

import { accessForRole, NO_ACCESS, type ViewerAccess } from "./access-rules";

export { accessForRole, NO_ACCESS };
export type { ViewerAccess };

/**
 * Reads the viewer's role the same way the read-only guard of the write routes does, so a page can show the
 * right controls on first paint. Server only. It reads and writes nothing; any failure means no access.
 */
export async function viewerAccess(businessId: string): Promise<ViewerAccess> {
  try {
    const actor = await getCurrentIdentity();
    if (!actor) return NO_ACCESS;
    const tenancy = getPersistenceContext().tenancyRepository;
    const membership = await createTenantContext(tenancy).getMembership(await resolveOnboardingActor(tenancy, actor), businessId as BusinessId);
    if (!membership || membership.status !== "active" || !membership.isActive) return NO_ACCESS;
    return accessForRole(membership.role);
  } catch {
    return NO_ACCESS;
  }
}
