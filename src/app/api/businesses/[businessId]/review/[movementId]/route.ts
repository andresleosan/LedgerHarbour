import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../modules/accounting/money-route-support";
import { applyReviewChoice } from "../../../../../../modules/bank/review";
import { reviewDependencies } from "../../../../../../modules/bank/review-route-support";
import { bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string; movementId: string }> };

const id = z.string().min(1).max(200);
const choiceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("category"), headingId: id }).strict(),
  z.object({ kind: z.literal("invoice"), source: id, itemId: id }).strict(),
  z.object({ kind: z.literal("owner_in") }).strict(),
  z.object({ kind: z.literal("owner_out") }).strict(),
  z.object({ kind: z.literal("loan"), loanId: id, interestPence: z.number().int().min(0).optional() }).strict(),
  z.object({ kind: z.literal("gst") }).strict(),
  z.object({ kind: z.literal("loan_in"), loanId: id.nullable(), lender: z.string().max(200).optional() }).strict(),
  z.object({ kind: z.literal("transfer"), accountId: id, headingId: id }).strict(),
]);
const bodySchema = z.object({
  choice: choiceSchema,
  ruleText: z.string().max(200).nullable().optional(),
  proposal: z.enum(["accepted", "changed"]).nullable().optional(),
  keepRule: z.boolean().optional(),
}).strict();

/** Files the line as the owner tapped: a category (keeping a rule), a suggested unpaid item, owner money, a loan received or repaid, GST or a transfer. */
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
    return NextResponse.json(await applyReviewChoice(businessId as BusinessId, movementId, parsed.data, actor, reviewDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}
