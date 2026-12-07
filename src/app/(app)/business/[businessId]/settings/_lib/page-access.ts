import { getCurrentIdentity } from "@/modules/auth/session";
import { getPersistenceContext } from "@/modules/persistence/repository-factory";
import { can } from "@/modules/permissions/authorize";
import { resolveOnboardingActor } from "@/modules/tenancy/business-service";
import { createTenantContext } from "@/modules/tenancy/tenant-context";
import type { BusinessId } from "@/modules/tenancy/types";

export interface PageAccess {
  businessName: string;
  businessOpen: boolean;
  role: "owner_admin" | "general_admin" | "administrator" | "accountant" | "viewer";
  canEdit: boolean;
  canManagePeople: boolean;
  isOwner: boolean;
}

/**
 * What the signed-in person may do in this business, read on the server so a page can say "read-only" on first
 * paint. `null` means unknown (no identity, no active membership, or any error): the page then behaves as before
 * and lets the API decide.
 */
export async function loadPageAccess(businessId: string): Promise<PageAccess | null> {
  try {
    const identity = await getCurrentIdentity();
    if (!identity) return null;
    const tenancy = getPersistenceContext().tenancyRepository;
    const userId = await resolveOnboardingActor(tenancy, identity);
    const membership = await createTenantContext(tenancy).getMembership(userId, businessId as BusinessId);
    if (!membership || membership.status !== "active" || !membership.isActive) return null;
    const business = await tenancy.findBusiness(businessId as BusinessId);
    if (!business) return null;
    const role = membership.role as PageAccess["role"];
    return {
      businessName: business.name,
      businessOpen: business.status === "active" && business.isActive,
      role,
      canEdit: can(role, "edit_finance"),
      canManagePeople: role === "owner_admin" || role === "general_admin",
      isOwner: role === "owner_admin",
    };
  } catch {
    return null;
  }
}
