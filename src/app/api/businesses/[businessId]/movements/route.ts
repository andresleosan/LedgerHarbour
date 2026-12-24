import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { createMovement, listMovements } from "../../../../../modules/accounting/money-service";
import { MOVEMENT_ORIGINS } from "../../../../../modules/accounting/money-repository";
import { identityRequired, invalidMoneyRequest, moneyDependencies, moneyErrorResponse, readJson } from "../../../../../modules/accounting/money-route-support";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

const createSchema = z.object({
  accountId: z.string(),
  date: z.string(),
  narrative: z.string(),
  headingId: z.string(),
  amount: z.string(),
  origin: z.enum(MOVEMENT_ORIGINS).optional(),
}).strict();

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const query = new URL(request.url).searchParams;
  const yearId = query.get("yearId");
  if (!yearId) return invalidMoneyRequest();
  try {
    const businessId = (await context.params).businessId as BusinessId;
    const movements = await listMovements(businessId, { yearId, accountId: query.get("accountId") ?? undefined }, actor, moneyDependencies());
    // A bank line that pays an invoice has no category of its own: the invoice carries it.
    const pays = new Map((await getPersistenceContext().bankRepository.listAllocations(businessId)).map((allocation) => [allocation.movementId, allocation.source]));
    return NextResponse.json(movements.map((movement) => (pays.has(movement.id) ? { ...movement, pays: pays.get(movement.id) } : movement)));
  } catch (error) { return moneyErrorResponse(error); }
}

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? createSchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  try {
    return NextResponse.json(await createMovement((await context.params).businessId as BusinessId, parsed.data, actor, moneyDependencies()), { status: 201 });
  } catch (error) { return moneyErrorResponse(error); }
}
