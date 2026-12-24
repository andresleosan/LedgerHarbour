import { NextResponse } from "next/server";

import { readOnce } from "../../../../../db/read-once";
import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { identityRequired } from "../../../../../modules/accounting/money-route-support";
import { reviewQueue } from "../../../../../modules/bank/review";
import { reviewDependencies } from "../../../../../modules/bank/review-route-support";
import { bankErrorResponse } from "../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 200;

/** LH-081: the statement lines waiting in «Por revisar», with their one-tap answers, and the latest lines a rule filed. */
async function read(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const asked = Number(new URL(request.url).searchParams.get("limit") ?? DEFAULT_LIMIT);
  const limit = Number.isSafeInteger(asked) && asked > 0 ? Math.min(asked, MAX_LIMIT) : DEFAULT_LIMIT;
  try {
    return NextResponse.json(await reviewQueue((await context.params).businessId as BusinessId, limit, actor, reviewDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));
