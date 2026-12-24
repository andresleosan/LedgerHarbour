import { NextResponse } from "next/server";

import { readOnce } from "../../../../../../db/read-once";
import { requireAccess } from "../../../../../../modules/experience/access";
import { explain } from "../../../../../../modules/experience/explain";
import { currentActorId, experienceErrorResponse, identityRequired, localeOf } from "../../../../../../modules/experience/route-support";
import { getPersistenceContext } from "../../../../../../modules/persistence/repository-factory";
import { decoded } from "../../../../../../modules/shared/decoded";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; figureKey: string }> };

/** EXP-3: the sentence and the rule rows behind one figure, as the register stands today. */
async function read(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const { businessId, figureKey } = await context.params;
    await requireAccess(businessId as BusinessId, actor, getPersistenceContext().tenancyRepository, "read_finance");
    return NextResponse.json(await explain(decoded(figureKey), new Date().toISOString().slice(0, 10), localeOf(request)));
  } catch (error) { return experienceErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
