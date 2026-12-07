import { getCurrentIdentity } from "@/modules/auth/session";
import { can } from "@/modules/permissions/authorize";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { resolveOnboardingActor } from "@/modules/tenancy/business-service";
import { createTenantContext } from "@/modules/tenancy/tenant-context";
import type { BusinessId } from "@/modules/tenancy/types";

/**
 * Whether the viewer may change money records, read the same way the write routes' read-only guard reads it,
 * so a client page can show the right controls on first paint. Server only; any failure means "cannot edit".
 * The server still authorises every request: this only decides what is shown.
 */
export async function viewerCanEdit(businessId: string): Promise<boolean> {
  try {
    const actor = await getCurrentIdentity();
    if (!actor) return false;
    const tenancy = getPersistenceContext().tenancyRepository;
    const membership = await createTenantContext(tenancy).getMembership(await resolveOnboardingActor(tenancy, actor), businessId as BusinessId);
    if (!membership || membership.status !== "active" || !membership.isActive) return false;
    return can(membership.role, "edit_finance");
  } catch {
    return false;
  }
}
