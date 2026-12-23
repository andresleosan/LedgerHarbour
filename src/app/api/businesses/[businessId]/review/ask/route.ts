import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../../modules/auth/session";
import { identityRequired } from "../../../../../../modules/accounting/money-route-support";
import { statementReaderMode } from "../../../../../../modules/ai/statement-ai-contract";
import { createRuntimeWorkerStatementAi } from "../../../../../../modules/ai/worker-statement-ai";
import { askAboutWaitingLines } from "../../../../../../modules/bank/auto-classify";
import { reviewDependencies } from "../../../../../../modules/bank/review-route-support";
import { bankErrorResponse } from "../../../../../../modules/bank/route-support";
import { localeOf } from "../../../../../../modules/experience/route-support";
import { getPersistenceContext } from "../../../../../../modules/persistence/repository-factory";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

/** «Por revisar» was opened: the lines the local reader was never asked about go to it, once each. Files nothing here. */
export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  try {
    const classifier = statementReaderMode() === "worker" ? createRuntimeWorkerStatementAi(getPersistenceContext().workerQueue) : undefined;
    return NextResponse.json({ queued: await askAboutWaitingLines((await context.params).businessId as BusinessId, actor, { ...reviewDependencies(), classifier, locale: localeOf(request) }) });
  } catch (error) { return bankErrorResponse(error); }
}
