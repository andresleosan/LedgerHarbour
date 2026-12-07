import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAccess } from "../../../../../modules/experience/access";
import { appBaseUrl } from "../../../../../modules/experience/base-url";
import { INVITATION_ROLES } from "../../../../../modules/experience/invitation-repository";
import { inviteMember, listInvitations } from "../../../../../modules/experience/invitations";
import { currentActorId, experienceErrorResponse, identityRequired, invalidExperienceRequest, readJsonBody } from "../../../../../modules/experience/route-support";
import { runtimeExperienceDependencies } from "../../../../../modules/experience/runtime";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

const bodySchema = z.object({ email: z.string().min(1).max(320), role: z.enum(INVITATION_ROLES) }).strict();

async function invitationDeps() {
  const deps = await runtimeExperienceDependencies();
  return { tenancy: deps.tenancy, invitations: deps.invitations, email: deps.email };
}

export async function GET(_request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    return NextResponse.json({ invitations: await listInvitations((await context.params).businessId as BusinessId, actor, await invitationDeps()) });
  } catch (error) { return experienceErrorResponse(error); }
}

/** CTL-1: the owner invites an accountant or a viewer. The link comes back once; only its hash is stored. */
export async function POST(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const businessId = (await context.params).businessId as BusinessId;
    const deps = await invitationDeps();
    // The capability is checked before the body, so a request that cannot succeed is refused as a 403 whatever it holds.
    await requireAccess(businessId, actor, deps.tenancy, "manage_general_admin");
    const json = await readJsonBody(request);
    const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
    if (!parsed?.success) return invalidExperienceRequest();
    return NextResponse.json(await inviteMember(businessId, actor, parsed.data, appBaseUrl(), deps), { status: 201 });
  } catch (error) { return experienceErrorResponse(error); }
}
