import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { buildPack, listPacks, summarise } from "../../../../../../modules/filings/pack";
import { filingErrorResponse, identityRequired, readJsonBody } from "../../../../../../modules/filings/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const kind = new URL(request.url).searchParams.get("kind") ?? undefined;
    return NextResponse.json({ packs: await listPacks((await context.params).businessId as BusinessId, actor, { kind }) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}

/** Builds (or returns) the pack of a kind and period: `{ kind, periodKey }`. */
export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const body = await readJsonBody(request);
  try {
    const pack = await buildPack((await context.params).businessId as BusinessId, String(body.kind ?? ""), String(body.periodKey ?? ""), actor);
    return NextResponse.json({ pack: summarise(pack) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
