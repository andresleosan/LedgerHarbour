import { NextResponse } from "next/server";

import { ACTIVITY_CATEGORIES, loadActivity, type ActivityCategory } from "../../../../../modules/experience/activity";
import { currentActorId, experienceErrorResponse, identityRequired, invalidExperienceRequest, localeOf } from "../../../../../modules/experience/route-support";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

/** CTL-2: who did what and when, newest first; `?category=` narrows it. */
export async function GET(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const category = new URL(request.url).searchParams.get("category");
    if (category !== null && !ACTIVITY_CATEGORIES.includes(category as ActivityCategory)) return invalidExperienceRequest();
    const persistence = getPersistenceContext();
    const entries = await loadActivity((await context.params).businessId as BusinessId, actor, persistence.tenancyRepository, localeOf(request), category ? { category: category as ActivityCategory } : {}, { invoices: persistence.invoiceRepository, sales: persistence.salesRepository, money: persistence.moneyRepository });
    return NextResponse.json({ entries });
  } catch (error) { return experienceErrorResponse(error); }
}
