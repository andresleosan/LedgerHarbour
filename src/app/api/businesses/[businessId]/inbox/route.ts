import { NextResponse } from "next/server";

import { readOnce } from "../../../../../db/read-once";
import { loadInbox } from "../../../../../modules/experience/inbox";
import { automaticThisMonth, loadPending } from "../../../../../modules/experience/pending";
import { statementQuestions } from "../../../../../modules/experience/questions";
import { STOP_TOPICS, whereTheAppStops } from "../../../../../modules/experience/boundaries";
import { requireAccess } from "../../../../../modules/experience/access";
import { currentActorId, experienceErrorResponse, identityRequired, localeOf } from "../../../../../modules/experience/route-support";
import { runtimeExperienceDependencies } from "../../../../../modules/experience/runtime";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

const QUESTIONS_SHOWN = 5;

/**
 * EXP-1 and EXP-2: the owner's inbox, and the first bank-line questions with their answers.
 * `?view=pending` answers for the «Por revisar» screen instead: the totals, the rows of notices and what the app did by itself. `?view=stops` answers only with where the app stops.
 */
async function read(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const businessId = (await context.params).businessId as BusinessId;
    const deps = await runtimeExperienceDependencies();
    await requireAccess(businessId, actor, deps.tenancy, "read_finance");
    const today = deps.today();
    const stopsFor = async () => {
      const year = (await deps.money.listYears(businessId)).find((candidate) => candidate.startDate <= today && today <= candidate.endDate);
      return Promise.all(STOP_TOPICS.map((topic) => whereTheAppStops(businessId, topic, today, localeOf(request), year?.id ?? null)));
    };
    const wanted = new URL(request.url).searchParams.get("view");
    if (wanted === "pending") {
      const [pending, automatic] = await Promise.all([loadPending(businessId, actor, deps), automaticThisMonth(businessId, deps)]);
      return NextResponse.json({ ...pending, automatic });
    }
    if (wanted === "stops") return NextResponse.json({ stops: await stopsFor() });
    const view = await loadInbox(businessId, actor, {
      sources: deps.inboxSources,
      questions: (id) => statementQuestions(id, { data: deps.bank, tenancy: deps.tenancy, headings: deps.headings, sources: deps.openItemSources }, QUESTIONS_SHOWN),
    });
    return NextResponse.json({ ...view, stops: await stopsFor() });
  } catch (error) { return experienceErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
