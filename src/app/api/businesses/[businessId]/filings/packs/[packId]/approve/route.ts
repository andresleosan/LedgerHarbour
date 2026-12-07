import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../../modules/auth/session";
import { approvePack, summarise } from "../../../../../../../../modules/filings/pack";
import { filingErrorResponse, identityRequired } from "../../../../../../../../modules/filings/route-support";
import type { BusinessId } from "../../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; packId: string }> };

/** Freezes the pack and marks its obligation approved. Needs approve_filing. */
export async function POST(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const { businessId, packId } = await context.params;
  try {
    return NextResponse.json({ pack: summarise(await approvePack(businessId as BusinessId, packId, actor)) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
