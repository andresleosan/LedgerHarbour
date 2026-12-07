import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../modules/auth/session";
import { acceptInvitation } from "../../../../modules/experience/invitations";
import { experienceErrorResponse, identityRequired, invalidExperienceRequest, readJsonBody } from "../../../../modules/experience/route-support";
import { runtimeExperienceDependencies } from "../../../../modules/experience/runtime";

const bodySchema = z.object({ token: z.string().min(20).max(200) }).strict();

/** The invited person, signed in, presents the token. Whether the address matches is decided in `acceptInvitation`. */
export async function POST(request: Request) {
  try {
    const identity = await getCurrentIdentity();
    if (!identity) return identityRequired();
    const json = await readJsonBody(request);
    const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
    if (!parsed?.success) return invalidExperienceRequest();
    const deps = await runtimeExperienceDependencies();
    return NextResponse.json(await acceptInvitation(parsed.data.token, identity, { tenancy: deps.tenancy, invitations: deps.invitations, email: deps.email }));
  } catch (error) { return experienceErrorResponse(error); }
}
