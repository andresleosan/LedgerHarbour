import { NextResponse } from "next/server";
import { z } from "zod";

import { identityRequired, invalidMoneyRequest, readJson } from "../../../../../../../modules/accounting/money-route-support";
import { getCurrentIdentity } from "../../../../../../../modules/auth/session";
import { correctStatementReading } from "../../../../../../../modules/bank/statement-pdf";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { statementPdfDependencies, statementPdfErrorResponse } from "../../support";

type RouteContext = { params: Promise<{ businessId: string; readingId: string }> };

const bodySchema = z.object({
  page: z.number().int().min(1).max(500),
  line: z.number().int().min(1).max(500),
  field: z.enum(["date", "description", "amount"]),
  value: z.string().max(500),
}).strict();

/** LH-080: the owner fixes one line the reader copied wrong; the check runs again. */
export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const identity = await getCurrentIdentity();
  if (!identity) return identityRequired();
  const json = await readJson(request);
  const parsed = json.ok ? bodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  const { businessId, readingId } = await context.params;
  try {
    return NextResponse.json(await correctStatementReading(businessId as BusinessId, readingId, parsed.data, identity, statementPdfDependencies()));
  } catch (error) { return statementPdfErrorResponse(error); }
}
