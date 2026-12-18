import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { identityRequired } from "../../../../../../../modules/accounting/money-route-support";
import { undoRuleCoding } from "../../../../../../../modules/bank/review";
import { reviewDependencies } from "../../../../../../../modules/bank/review-route-support";
import { bankErrorResponse } from "../../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string; movementId: string }> };

/** «Deshacer»: a line a rule filed goes back to «Por revisar». */
export async function POST(_request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const { businessId, movementId } = await context.params;
  try {
    return NextResponse.json(await undoRuleCoding(businessId as BusinessId, movementId, actor, reviewDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
