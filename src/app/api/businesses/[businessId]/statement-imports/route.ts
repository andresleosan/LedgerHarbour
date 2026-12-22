import { NextResponse } from "next/server";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { identityRequired, invalidMoneyRequest, moneyDependencies, readJson } from "../../../../../modules/accounting/money-route-support";
import { importStatement } from "../../../../../modules/accounting/statement-import-service";
import { statementReaderMode } from "../../../../../modules/ai/statement-ai-contract";
import { createRuntimeWorkerStatementAi } from "../../../../../modules/ai/worker-statement-ai";
import { queueAutoClassification } from "../../../../../modules/bank/auto-classify";
import { bankDependencies } from "../../../../../modules/bank/route-support";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import type { BusinessId } from "../../../../../modules/tenancy/types";
import { guardStatementUpload, statementBodySchema, statementErrorResponse } from "./support";
import { refuseReadOnlyMember } from "../../../../../modules/permissions/read-only-guard";

type RouteContext = { params: Promise<{ businessId: string }> };

export async function POST(request: Request, context: RouteContext) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  const actor = await getCurrentIdentity();
  if (!actor) return identityRequired();
  const refused = await guardStatementUpload(request, actor);
  if (refused) return refused;
  const json = await readJson(request);
  const parsed = json.ok ? statementBodySchema.safeParse(json.body) : null;
  if (!parsed?.success) return invalidMoneyRequest();
  const businessId = (await context.params).businessId as BusinessId;
  try {
    const imported = await importStatement(businessId, parsed.data, actor, moneyDependencies());
    // LH-082: with the business's auto-accept and the local reader, the lines left in «Por revisar» go to the reader by
    // themselves. Never throws; nothing is queued otherwise.
    if (statementReaderMode() === "worker") {
      const persistence = getPersistenceContext();
      await queueAutoClassification(businessId, imported.waitingMovementIds, actor, {
        ...bankDependencies(), readerSettings: persistence.profileRepository, classifier: createRuntimeWorkerStatementAi(persistence.workerQueue),
      });
    }
    return NextResponse.json(imported, { status: 201 });
  } catch (error) { return statementErrorResponse(error); }
}
