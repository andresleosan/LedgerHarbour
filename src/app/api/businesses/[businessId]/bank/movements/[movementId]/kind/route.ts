import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../../../modules/accounting/money-route-support";
import { setMovementKind } from "../../../../../../../../modules/bank/owner-money";
import { bankDependencies, bankErrorResponse } from "../../../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string; movementId: string }> };

const bodySchema = z.object({ kind: z.enum(["ordinary", "owner_in", "owner_out", "loan_repayment"]) }).strict();

export async function PATCH(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  const { businessId, movementId } = await context.params;
  try {
    return NextResponse.json(await setMovementKind(businessId as BusinessId, movementId, parsed.data.kind, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
