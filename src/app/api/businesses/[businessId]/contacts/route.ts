import { NextResponse } from "next/server";

import { readOnce } from "../../../../../db/read-once";
import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { listContacts } from "../../../../../modules/purchases/purchases-service";
import { purchasesDependencies, purchasesErrorResponse, UNAUTHENTICATED } from "../../../../../modules/purchases/route-support";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

async function read(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return UNAUTHENTICATED();
  try {
    const { businessId } = await context.params;
    const contacts = await listContacts(businessId as BusinessId, identity, purchasesDependencies());
    return NextResponse.json({ contacts }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return purchasesErrorResponse(error);
  }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
