import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../modules/accounting/money-route-support";
import { confirmAccountUnused, getAccountCoverage } from "../../../../../../modules/bank/statement-periods";
import { bankDependencies, bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

const bodySchema = z.object({ accountId: z.string().min(1), from: z.string(), to: z.string() }).strict();

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const query = new URL(request.url).searchParams;
  const accountId = query.get("accountId");
  const from = query.get("from");
  const to = query.get("to");
  if (!accountId || (from === null) !== (to === null)) return invalidMoneyRequest();
  try {
    return NextResponse.json(await getAccountCoverage((await context.params).businessId as BusinessId, accountId, from !== null && to !== null ? { from, to } : undefined, actor, bankDependencies()));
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
    return NextResponse.json(await confirmAccountUnused((await context.params).businessId as BusinessId, parsed.data.accountId, { from: parsed.data.from, to: parsed.data.to }, actor, bankDependencies()), { status: 201 });
  } catch (error) { return bankErrorResponse(error); }
}
