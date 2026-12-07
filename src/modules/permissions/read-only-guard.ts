import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../auth/session";
import { getPersistenceContext } from "../persistence/repository-factory";
import { resolveOnboardingActor } from "../tenancy/business-service";
import { createTenantContext } from "../tenancy/tenant-context";
import type { BusinessId } from "../tenancy/types";
import { can } from "./authorize";

/**
 * The first line of a write route. A member whose role cannot edit the books (the viewer and the accountant) is
 * refused with 403 before the body is read, so an empty or odd body never answers 400 to them. Everyone else, and
 * a caller who is not a member, passes: the route and its service still check their own capability and answer
 * 401 or 404 as before.
 */
export async function refuseReadOnlyMember(context: { params: Promise<{ businessId: string }> }): Promise<NextResponse | null> {
  const actor = await getCurrentIdentity();
  if (!actor) return null;
  const tenancy = getPersistenceContext().tenancyRepository;
  const membership = await createTenantContext(tenancy).getMembership(await resolveOnboardingActor(tenancy, actor), (await context.params).businessId as BusinessId);
  if (!membership || membership.status !== "active" || !membership.isActive || can(membership.role, "edit_finance")) return null;
  return NextResponse.json({ error: { code: "INSUFFICIENT_CAPABILITY", message: "Your role cannot change this." } }, { status: 403 });
}
