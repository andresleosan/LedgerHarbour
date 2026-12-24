import { NextResponse } from "next/server";

import { readOnce } from "../../../../../db/read-once";
import { isMonth, loadMonthly } from "../../../../../modules/experience/monthly";
import { currentActorId, experienceErrorResponse, identityRequired, invalidExperienceRequest } from "../../../../../modules/experience/route-support";
import { runtimeExperienceDependencies } from "../../../../../modules/experience/runtime";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** EXP-4: the monthly check for `?month=YYYY-MM`, the last finished month when absent. */
async function read(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const month = new URL(request.url).searchParams.get("month");
    if (month !== null && !isMonth(month)) return invalidExperienceRequest();
    return NextResponse.json(await loadMonthly((await context.params).businessId as BusinessId, actor, month, await runtimeExperienceDependencies()));
  } catch (error) { return experienceErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
