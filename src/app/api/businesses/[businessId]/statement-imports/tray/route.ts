import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, moneyDependencies, moneyErrorResponse } from "../../../../../../modules/accounting/money-route-support";
import { listUncodedStatementMovements } from "../../../../../../modules/accounting/statement-import-service";
import { statementReaderMode } from "../../../../../../modules/ai/statement-ai-contract";
import { getPersistenceContext } from "../../../../../../modules/persistence/repository-factory";
import { linesBeingClassified } from "../../../../../../modules/worker/auto-proposal";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, context: RouteContext) {
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const yearId = new URL(request.url).searchParams.get("yearId");
  if (!yearId) return invalidMoneyRequest();
  try {
    const businessId = (await context.params).businessId as BusinessId;
    const rows = await listUncodedStatementMovements(businessId, yearId, actor, moneyDependencies());
    // LH-082: with the local reader, which of them it is still classifying by itself.
    const withReader = await linesBeingClassified(rows.length > 0 && statementReaderMode() === "worker" ? getPersistenceContext().workerQueue : null, businessId);
    return NextResponse.json(rows.map((row) => (withReader.has(row.id) ? { ...row, classifying: true } : row)));
  } catch (error) { return moneyErrorResponse(error); }
}
