import { NextResponse } from "next/server";
import { z } from "zod";

import { readOnce } from "../../../../../db/read-once";
import { addDays, addMonthsClamped } from "../../../../../modules/profile/dates";
import { profileDependencies } from "../../../../../modules/profile/dependencies";
import { PERIOD_STATUSES } from "../../../../../modules/profile/repository";
import { currentActorId, identityRequired, invalidProfileRequest, profileErrorResponse, readJsonBody } from "../../../../../modules/profile/route-support";
import { changeObligationStatus, getSetupState, listObligationPeriodsFor } from "../../../../../modules/profile/service";
import { thresholdWarnings } from "../../../../../modules/profile/watch";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../modules/permissions/read-only-guard";
import { isIsoDate } from "../../../../../modules/shared/iso-date";

type RouteContext = { params: Promise<{ businessId: string }> };

const isoDate = z.string().refine(isIsoDate);
const patchSchema = z
  .object({
    kind: z.string().min(1).max(100),
    periodKey: z.string().min(1).max(50),
    status: z.enum(PERIOD_STATUSES),
    filedOn: isoDate.optional(),
    filedReference: z.string().max(200).nullable().optional(),
    paidOn: isoDate.optional(),
    paidReference: z.string().max(200).nullable().optional(),
  })
  .strict();

/** The calendar: what is due in the range (the next twelve months by default) and the threshold warnings. */
async function read(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const params = new URL(request.url).searchParams;
    const today = new Date().toISOString().slice(0, 10);
    const from = params.get("from") ?? today;
    const to = params.get("to") ?? addDays(addMonthsClamped(from, 12), -1);
    if (!isoDate.safeParse(from).success || !isoDate.safeParse(to).success) return invalidProfileRequest();
    const businessId = (await context.params).businessId as BusinessId;
    const deps = profileDependencies();
    const periods = await listObligationPeriodsFor(businessId, actor, { from, to }, deps);
    const warnings = await thresholdWarnings(businessId, today, deps);
    // Not done: nobody has said what kind of business this is, so the dates are those of the default profile.
    const { done, dates } = await getSetupState(businessId, actor, deps);
    return NextResponse.json({ today, periods, warnings, setup: { done, dates } });
  } catch (error) { return profileErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));

export async function PATCH(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const json = await readJsonBody(request);
    const parsed = json.ok ? patchSchema.safeParse(json.body) : null;
    if (!parsed?.success) return invalidProfileRequest();
    const { kind, periodKey, status, ...meta } = parsed.data;
    return NextResponse.json(await changeObligationStatus((await context.params).businessId as BusinessId, kind, periodKey, status, { actorId: actor, ...meta }));
  } catch (error) { return profileErrorResponse(error); }
}
