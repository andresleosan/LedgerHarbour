import { NextResponse } from "next/server";
import { z } from "zod";

import { readOnce } from "../../../../../../db/read-once";
import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../modules/accounting/money-route-support";
import { createLoan, listLoans } from "../../../../../../modules/bank/loans";
import { bankDependencies, bankErrorResponse } from "../../../../../../modules/bank/route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

const bodySchema = z.object({
  clientKey: z.string().optional(),
  lender: z.string(),
  principalPence: z.number().int(),
  drawnOn: z.string(),
  interestRate: z.string().nullable().optional(),
  contactId: z.string().min(1).nullable().optional(),
  documentId: z.string().min(1).nullable().optional(),
}).strict();

async function read(_request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    return NextResponse.json(await listLoans((await context.params).businessId as BusinessId, actor, bankDependencies()));
  } catch (error) { return bankErrorResponse(error); }
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: RouteContext) => readOnce(() => read(request, context));

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  try {
    return NextResponse.json(await createLoan((await context.params).businessId as BusinessId, parsed.data, actor, bankDependencies()), { status: 201 });
  } catch (error) { return bankErrorResponse(error); }
}
