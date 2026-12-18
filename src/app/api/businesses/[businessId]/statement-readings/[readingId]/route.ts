import { NextResponse } from "next/server";

import { identityRequired } from "../../../../../../modules/accounting/money-route-support";
import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { discardStatementReading, getStatementReading } from "../../../../../../modules/bank/statement-pdf";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { statementPdfDependencies, statementPdfErrorResponse } from "../support";

type RouteContext = { params: Promise<{ businessId: string; readingId: string }> };

/** The reading as it stands; one the server stopped in the middle of starts again here. */
export async function GET(_request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return identityRequired();
  const { businessId, readingId } = await context.params;
  try {
    return NextResponse.json(await getStatementReading(businessId as BusinessId, readingId, identity, statementPdfDependencies()), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return statementPdfErrorResponse(error); }
}

export async function DELETE(_request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const identity = await getCurrentIdentity();
  if (!identity) return identityRequired();
  const { businessId, readingId } = await context.params;
  try {
    return NextResponse.json(await discardStatementReading(businessId as BusinessId, readingId, identity, statementPdfDependencies()));
  } catch (error) { return statementPdfErrorResponse(error); }
}
