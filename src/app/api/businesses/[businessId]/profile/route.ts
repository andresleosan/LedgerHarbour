import { NextResponse } from "next/server";
import { z } from "zod";

import { IDENTIFIER_KINDS } from "../../../../../modules/profile/repository";
import { currentActorId, identityRequired, invalidProfileRequest, profileErrorResponse, readJsonBody } from "../../../../../modules/profile/route-support";
import { getProfileView, saveProfileAnswers } from "../../../../../modules/profile/service";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { isIsoDate } from "../../../../../modules/shared/iso-date";

type RouteContext = { params: Promise<{ businessId: string }> };

const isoDate = z.string().refine(isIsoDate);
const saveSchema = z
  .object({
    answers: z.array(z.object({ key: z.string().max(100), value: z.string().max(2000), effectiveFrom: isoDate }).strict()).max(60).optional(),
    yearEnd: z.object({ month: z.number().int(), day: z.number().int() }).strict().optional(),
    identifiers: z.object(Object.fromEntries(IDENTIFIER_KINDS.map((kind) => [kind, z.string().max(100).nullable().optional()]))).strict().optional(),
  })
  .strict();

export async function GET(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const date = new URL(request.url).searchParams.get("date") ?? new Date().toISOString().slice(0, 10);
    if (!isoDate.safeParse(date).success) return invalidProfileRequest();
    return NextResponse.json(await getProfileView((await context.params).businessId as BusinessId, actor, date));
  } catch (error) { return profileErrorResponse(error); }
}

export async function PUT(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const json = await readJsonBody(request);
    const parsed = json.ok ? saveSchema.safeParse(json.body) : null;
    if (!parsed?.success) return invalidProfileRequest();
    return NextResponse.json(await saveProfileAnswers((await context.params).businessId as BusinessId, parsed.data, actor));
  } catch (error) { return profileErrorResponse(error); }
}
