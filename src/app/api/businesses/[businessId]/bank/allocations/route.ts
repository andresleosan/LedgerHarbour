import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../modules/accounting/money-route-support";
import { allocateMovement, listMovementAllocations } from "../../../../../../modules/bank/service";
import { bankDependencies, bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

const bodySchema = z.object({
  movementId: z.string().min(1),
  parts: z.array(z.object({ source: z.string().min(1), itemId: z.string().min(1), amountPence: z.number().int() }).strict()).max(200),
}).strict();

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const movementId = new URL(request.url).searchParams.get("movementId");
  if (!movementId) return invalidMoneyRequest();
  try {
    return NextResponse.json(await listMovementAllocations((await context.params).businessId as BusinessId, movementId, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  try {
    return NextResponse.json(await allocateMovement((await context.params).businessId as BusinessId, parsed.data.movementId, parsed.data.parts, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
