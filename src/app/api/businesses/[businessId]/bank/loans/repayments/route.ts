import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../../modules/accounting/money-route-support";
import { recordLoanRepayment } from "../../../../../../../modules/bank/loans";
import { bankDependencies, bankErrorResponse } from "../../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

const bodySchema = z.object({ movementId: z.string().min(1), loanId: z.string().min(1), capitalPence: z.number().int(), interestPence: z.number().int() }).strict();

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  const { movementId, ...split } = parsed.data;
  try {
    return NextResponse.json(await recordLoanRepayment((await context.params).businessId as BusinessId, movementId, split, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
