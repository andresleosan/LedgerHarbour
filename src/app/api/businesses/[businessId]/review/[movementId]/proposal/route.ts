import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../../modules/accounting/money-route-support";
import { OWNER_TEXT_MAX, proposeForLine } from "../../../../../../../modules/bank/review";
import { createStatementAi } from "../../../../../../../modules/ai/statement-ai";
import { reviewDependencies } from "../../../../../../../modules/bank/review-route-support";
import { bankErrorResponse } from "../../../../../../../modules/bank/route-support";
import { getPersistenceContext } from "../../../../../../../modules/persistence/repository-factory";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string; movementId: string }> };

const bodySchema = z.object({ text: z.string().max(OWNER_TEXT_MAX * 2), locale: z.enum(["en", "es"]).default("en") }).strict();

/** AUT-4: what the AI proposes for one line from the owner's words. Nothing is applied. */
export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  const { businessId, movementId } = await context.params;
  try {
    return NextResponse.json(await proposeForLine(businessId as BusinessId, movementId, parsed.data.text, parsed.data.locale, actor, { ...reviewDependencies(), ai: createStatementAi(process.env, getPersistenceContext().workerQueue) }));
  } catch (error) { return bankErrorResponse(error); }
}
