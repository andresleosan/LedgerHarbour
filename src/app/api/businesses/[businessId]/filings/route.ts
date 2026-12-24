import { NextResponse } from "next/server";

import { readOnce } from "../../../../../db/read-once";
import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { filingErrorResponse, identityRequired } from "../../../../../modules/filings/route-support";
import { listFilings } from "../../../../../modules/filings/service";
import { currentActorId } from "../../../../../modules/profile/route-support";
import { getSetupState } from "../../../../../modules/profile/service";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { isIsoDate } from "../../../../../modules/shared/iso-date";

type RouteContext = { params: Promise<{ businessId: string }> };

/** The obligations due in `?from=&to=` (at most 36 months) that a pack prepares, each with its latest pack. */
async function read(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const query = new URL(request.url).searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const from = query.get("from") ?? `${Number(today.slice(0, 4)) - 1}-01-01`;
  const to = query.get("to") ?? `${Number(today.slice(0, 4)) + 1}-12-31`;
  if (!isIsoDate(from) || !isIsoDate(to)) return NextResponse.json({ error: { code: "INVALID_REQUEST", message: "Dates must look like 2026-01-31." } }, { status: 400 });
  try {
    const businessId = (await context.params).businessId as BusinessId;
    const rows = await listFilings(businessId, actor, { from, to });
    const person = await currentActorId();
    return NextResponse.json({ rows, legalForms: person ? (await getSetupState(businessId, person)).legalForms : [] }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
