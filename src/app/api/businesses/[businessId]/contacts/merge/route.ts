import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { mergeContacts } from "../../../../../../modules/purchases/purchases-service";
import { purchasesDependencies, purchasesErrorResponse, UNAUTHENTICATED } from "../../../../../../modules/purchases/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };
const body = z.object({ fromId: z.string().min(1).max(200), intoId: z.string().min(1).max(200) }).strict();

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const identity = await getCurrentIdentity();
  if (!identity) return UNAUTHENTICATED();
  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_MERGE", message: "Those contacts cannot be merged." } }, { status: 400 });
  try {
    const { businessId } = await context.params;
    return NextResponse.json(await mergeContacts(businessId as BusinessId, parsed.data.fromId, parsed.data.intoId, identity, purchasesDependencies()));
  } catch (error) {
    return purchasesErrorResponse(error);
  }
}
