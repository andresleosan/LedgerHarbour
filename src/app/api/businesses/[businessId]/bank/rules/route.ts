import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../modules/accounting/money-route-support";
import { createCodingRule, createRuleFromMovement, listCodingRules } from "../../../../../../modules/bank/rules";
import { bankDependencies, bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

const gstTreatment = z.enum(["standard", "zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"]);
const fromMovementSchema = z.object({ movementId: z.string().min(1), descriptionContains: z.string().optional(), gstTreatment: gstTreatment.nullable().optional() }).strict();
const ruleSchema = z.object({
  descriptionContains: z.string(),
  direction: z.enum(["in", "out", "any"]).optional(),
  moneyAccountId: z.string().min(1).nullable().optional(),
  headingId: z.string().min(1),
  gstTreatment: gstTreatment.nullable().optional(),
  priority: z.number().int().optional(),
}).strict();

export async function GET(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json(await listCodingRules((await context.params).businessId as BusinessId, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  if (!json.ok) return invalidMoneyRequest();
  const fromMovement = json.body !== null && typeof json.body === "object" && "movementId" in json.body;
  const parsed = fromMovement ? fromMovementSchema.safeParse(json.body) : ruleSchema.safeParse(json.body);
  if (!parsed.success) return invalidMoneyRequest();
  const businessId = (await context.params).businessId as BusinessId;
  try {
    const dependencies = bankDependencies();
    if ("movementId" in parsed.data) {
      const { movementId, ...options } = parsed.data;
      return NextResponse.json(await createRuleFromMovement(businessId, movementId, options, actor, dependencies), { status: 201 });
    }
    return NextResponse.json(await createCodingRule(businessId, parsed.data, actor, dependencies), { status: 201 });
  } catch (error) { return bankErrorResponse(error); }
}
