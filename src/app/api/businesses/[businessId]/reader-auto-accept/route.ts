import { NextResponse } from "next/server";
import { z } from "zod";

import { currentActorId, identityRequired, invalidProfileRequest, profileErrorResponse, readJsonBody } from "../../../../../modules/profile/route-support";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { getReaderAutoAccept, setReaderAutoAccept } from "../../../../../modules/worker/auto-accept-setting";

type RouteContext = { params: Promise<{ businessId: string }> };

// The mode itself is checked after the role, so a member who may not change it is told so first.
const saveSchema = z.object({ mode: z.string().max(20).optional() }).strict();
const NO_STORE = { "Cache-Control": "private, no-store" };

/** LH-082: whether readings that pass every check enter the books without waiting for a person («on» or «off»). */
export async function GET(_request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    return NextResponse.json(await getReaderAutoAccept((await context.params).businessId as BusinessId, actor), { headers: NO_STORE });
  } catch (error) { return profileErrorResponse(error); }
}

export async function PUT(request: Request, context: RouteContext) {
  try {
    const actor = await currentActorId();
    if (!actor) return identityRequired();
    const json = await readJsonBody(request);
    const parsed = json.ok ? saveSchema.safeParse(json.body) : null;
    if (!parsed?.success) return invalidProfileRequest();
    return NextResponse.json(await setReaderAutoAccept((await context.params).businessId as BusinessId, parsed.data.mode, actor), { headers: NO_STORE });
  } catch (error) { return profileErrorResponse(error); }
}
