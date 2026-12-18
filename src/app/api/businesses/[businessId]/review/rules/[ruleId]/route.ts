import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../../modules/accounting/money-route-support";
import { changeReviewRuleText } from "../../../../../../../modules/bank/review";
import { reviewDependencies } from "../../../../../../../modules/bank/review-route-support";
import { bankErrorResponse } from "../../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string; ruleId: string }> };

const bodySchema = z.object({ movementId: z.string().min(1).max(200), text: z.string().max(200) }).strict();

/** Changes the text of a rule kept from «Por revisar»; it must still be in the line it came from. */
export async function PATCH(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  const { businessId, ruleId } = await context.params;
  try {
    return NextResponse.json(await changeReviewRuleText(businessId as BusinessId, ruleId, parsed.data.movementId, parsed.data.text, actor, reviewDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
