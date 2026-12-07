import { NextResponse } from "next/server";

import { loadInbox } from "../../../../../modules/experience/inbox";
import { statementQuestions } from "../../../../../modules/experience/questions";
import { requireAccess } from "../../../../../modules/experience/access";
import { currentActorId, experienceErrorResponse, identityRequired } from "../../../../../modules/experience/route-support";
import { runtimeExperienceDependencies } from "../../../../../modules/experience/runtime";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

const QUESTIONS_SHOWN = 5;

/** EXP-1 and EXP-2: the owner's inbox, and the first bank-line questions with their answers. */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const businessId = (await context.params).businessId as BusinessId;
    const deps = await runtimeExperienceDependencies();
    await requireAccess(businessId, actor, deps.tenancy, "read_finance");
    return NextResponse.json(await loadInbox(businessId, actor, {
      sources: deps.inboxSources,
      questions: (id) => statementQuestions(id, { data: deps.bank, headings: deps.headings, sources: deps.openItemSources }, QUESTIONS_SHOWN),
    }));
  } catch (error) { return experienceErrorResponse(error); }
}
