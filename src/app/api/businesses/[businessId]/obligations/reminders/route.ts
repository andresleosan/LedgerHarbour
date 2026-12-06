import { NextResponse } from "next/server";

import { profileDependencies, requireProfileCapability } from "../../../../../../modules/profile/dependencies";
import { sendDueReminders } from "../../../../../../modules/profile/reminders";
import { currentActorId, identityRequired, profileErrorResponse } from "../../../../../../modules/profile/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** Sends the reminders that are due today, once per obligation period and lead time. */
export async function POST(_request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const businessId = (await context.params).businessId as BusinessId;
    const deps = profileDependencies();
    await requireProfileCapability(businessId, actor, deps.tenancy, "edit_finance");
    return NextResponse.json({ reminded: await sendDueReminders(businessId, deps) });
  } catch (error) { return profileErrorResponse(error); }
}
