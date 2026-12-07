import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../../modules/auth/session";
import { recordFiled, summarise } from "../../../../../../../../modules/filings/pack";
import { filingErrorResponse, identityRequired, readJsonBody } from "../../../../../../../../modules/filings/route-support";
import type { BusinessId } from "../../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; packId: string }> };

/** `{ filedOn, reference?, documentId? }`: the owner says they filed it. */
export async function POST(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const { businessId, packId } = await context.params;
  const body = await readJsonBody(request);
  try {
    const pack = await recordFiled(businessId as BusinessId, packId, actor, { filedOn: body.filedOn as string, reference: body.reference as string | undefined, documentId: body.documentId as string | undefined });
    return NextResponse.json({ pack: summarise(pack) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
