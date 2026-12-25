import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../../modules/accounting/money-route-support";
import { attachStatementEvidence, getReconciliation, markStatementPeriodReconciled, setStatementBalances } from "../../../../../../../modules/bank/statement-periods";
import { bankDependencies, bankErrorResponse } from "../../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string; periodId: string }> };

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reconcile") }).strict(),
  z.object({ action: z.literal("balances"), openingPence: z.number().int(), closingPence: z.number().int(), setOpening: z.boolean().optional() }).strict(),
  z.object({ action: z.literal("evidence"), documentId: z.string().min(1) }).strict(),
]);

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const { businessId, periodId } = await context.params;
  try {
    return NextResponse.json(await getReconciliation(businessId as BusinessId, periodId, actor, bankDependencies()));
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
  const { businessId: rawBusinessId, periodId } = await context.params;
  const businessId = rawBusinessId as BusinessId;
  const body = parsed.data;
  try {
    const dependencies = bankDependencies();
    if (body.action === "reconcile") return NextResponse.json(await markStatementPeriodReconciled(businessId, periodId, actor, dependencies));
    if (body.action === "balances") return NextResponse.json(await setStatementBalances(businessId, periodId, { openingPence: body.openingPence, closingPence: body.closingPence, setOpening: body.setOpening }, actor, dependencies));
    return NextResponse.json(await attachStatementEvidence(businessId, periodId, body.documentId, actor, dependencies));
  } catch (error) { return bankErrorResponse(error); }
}
