import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { getPack } from "../../../../../../../modules/filings/pack";
import { filingErrorResponse, identityRequired } from "../../../../../../../modules/filings/route-support";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string; packId: string }> };

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const { businessId, packId } = await context.params;
  try {
    return NextResponse.json(await getPack(businessId as BusinessId, packId, actor), { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return filingErrorResponse(error); }
}
