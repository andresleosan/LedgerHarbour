import { z } from "zod";

import { addAccount, listChart } from "../../../../../../modules/ledger/chart-service";
import { LedgerServiceError } from "../../../../../../modules/ledger/ledger-access";
import { ledgerRoute } from "../../../../../../modules/ledger/ledger-route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type Ctx = { params: Promise<{ businessId: string }> };
const schema = z.object({ name: z.string(), parentKey: z.string() }).strict();

export async function GET(_request: Request, context: Ctx) {
  return ledgerRoute(context, null, ({ actor, params }) => listChart(params.businessId as BusinessId, actor));
}

export async function POST(request: Request, context: Ctx) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  return ledgerRoute(context, request, async ({ actor, params, body }) => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new LedgerServiceError("INVALID_REQUEST");
    return addAccount(params.businessId as BusinessId, parsed.data, actor);
  }, { status: 201, body: true });
}
