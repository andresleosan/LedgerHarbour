import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../../modules/accounting/money-route-support";
import { listRulePastEffects, setCodingRuleActive } from "../../../../../../../modules/bank/rules";
import { bankDependencies, bankErrorResponse } from "../../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string; ruleId: string }> };

const bodySchema = z.object({ isActive: z.boolean() }).strict();

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const { businessId, ruleId } = await context.params;
  try {
    return NextResponse.json(await listRulePastEffects(businessId as BusinessId, ruleId, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}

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
    return NextResponse.json(await setCodingRuleActive(businessId as BusinessId, ruleId, parsed.data.isActive, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
