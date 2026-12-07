import { z } from "zod";

import { LedgerServiceError } from "../../../../../../../modules/ledger/ledger-access";
import { ledgerRoute } from "../../../../../../../modules/ledger/ledger-route-support";
import { unlockPeriod } from "../../../../../../../modules/ledger/ledger-service";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type Ctx = { params: Promise<{ businessId: string }> };
const schema = z.object({ from: z.string(), to: z.string(), reason: z.string() }).strict();

/** Needs the `unlock_period` capability and a reason. */
export async function POST(request: Request, context: Ctx) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  return ledgerRoute(context, request, async ({ actor, params, body }) => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new LedgerServiceError("INVALID_REQUEST");
    await unlockPeriod(params.businessId as BusinessId, parsed.data, actor);
  }, { body: true });
}
