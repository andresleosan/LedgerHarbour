import { NextResponse } from "next/server";

import { readOnce } from "../../../../../../../db/read-once";
import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { identityRequired } from "../../../../../../../modules/accounting/money-route-support";
import { bankDependencies, bankErrorResponse } from "../../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { listRepaymentLines } from "./repayment-lines";

type RouteContext = { params: Promise<{ businessId: string }> };

/** The statement lines a loan repayment can be recorded against (no write, so no read-only refusal). */
async function read(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json(await listRepaymentLines((await context.params).businessId as BusinessId, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
