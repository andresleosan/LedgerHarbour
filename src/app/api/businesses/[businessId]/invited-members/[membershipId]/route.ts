import { NextResponse } from "next/server";

import { removeInvitedMember } from "../../../../../../modules/experience/invitations";
import { currentActorId, experienceErrorResponse, identityRequired } from "../../../../../../modules/experience/route-support";
import { getPersistenceContext } from "../../../../../../modules/persistence/repository-factory";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; membershipId: string }> };

/** The owner takes an accountant's or a viewer's access away. */
export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const { businessId, membershipId } = await context.params;
    await removeInvitedMember(businessId as BusinessId, actor, membershipId, { tenancy: getPersistenceContext().tenancyRepository });
    return NextResponse.json({ ok: true });
  } catch (error) { return experienceErrorResponse(error); }
}
