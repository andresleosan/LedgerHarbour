import { NextResponse } from "next/server";

import { revokeInvitation } from "../../../../../../modules/experience/invitations";
import { currentActorId, experienceErrorResponse, identityRequired } from "../../../../../../modules/experience/route-support";
import { runtimeExperienceDependencies } from "../../../../../../modules/experience/runtime";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; invitationId: string }> };

export async function DELETE(_request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const { businessId, invitationId } = await context.params;
    const deps = await runtimeExperienceDependencies();
    await revokeInvitation(businessId as BusinessId, actor, invitationId, { tenancy: deps.tenancy, invitations: deps.invitations, email: deps.email });
    return NextResponse.json({ ok: true });
  } catch (error) { return experienceErrorResponse(error); }
}
