import { NextResponse } from "next/server";

import { readOnce } from "../../../../../db/read-once";
import { pendingTotals } from "../../../../../modules/experience/pending";
import { currentActorId, experienceErrorResponse, identityRequired } from "../../../../../modules/experience/route-support";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** The number beside "To review" in the menu: the same totals as the page itself. */
async function read(_request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const totals = await pendingTotals((await context.params).businessId as BusinessId, actor);
    return NextResponse.json(totals, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return experienceErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
