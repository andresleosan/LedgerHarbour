import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../modules/accounting/money-route-support";
import { confirmTogether } from "../../../../../../modules/bank/review";
import { reviewDependencies } from "../../../../../../modules/bank/review-route-support";
import { bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

const id = z.string().min(1).max(200);
const bodySchema = z.object({
  lines: z.array(z.object({
    movementId: id,
    choice: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("category"), headingId: id }).strict(),
      z.object({ kind: z.literal("invoice"), source: id, itemId: id }).strict(),
      z.object({ kind: z.literal("owner_in") }).strict(),
      z.object({ kind: z.literal("owner_out") }).strict(),
    ]),
  }).strict()).min(1).max(200),
}).strict();

/** «Confirmar las N»: files several lines as proposed; each one that cannot go stays waiting and says why. */
export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  try {
    return NextResponse.json({ results: await confirmTogether((await context.params).businessId as BusinessId, parsed.data.lines, actor, reviewDependencies()) });
  } catch (error) { return bankErrorResponse(error); }
}
