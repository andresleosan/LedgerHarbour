import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../modules/auth/session";
import { previewInvitation } from "../../../../modules/experience/invitation-preview";
import { acceptInvitation } from "../../../../modules/experience/invitations";
import { ExperienceError } from "../../../../modules/experience/errors";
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

/**
 * What the invitation is for: business, role, and whether the signed-in address may accept. Identity is required.
 * It always answers 200 (`valid: false` carries the reason), so a refused token does not show as a failed request in the browser.
 */
export async function GET(request: Request) {
  try {
    const identity = await getCurrentIdentity();
    if (!identity) return identityRequired();
    const token = new URL(request.url).searchParams.get("token") ?? "";
    const deps = await runtimeExperienceDependencies();
    try {
      const preview = await previewInvitation(token, identity, { tenancy: deps.tenancy, invitations: deps.invitations });
      return NextResponse.json({ valid: true, ...preview, email: identity.email });
    } catch (error) {
      if (error instanceof ExperienceError && error.code.startsWith("INVITATION_")) return NextResponse.json({ valid: false, code: error.code });
      throw error;
    }
  } catch (error) { return experienceErrorResponse(error); }
}
