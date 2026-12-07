import { z } from "zod";

import { mapHeading } from "../../../../../../../modules/ledger/chart-service";
import { LedgerServiceError } from "../../../../../../../modules/ledger/ledger-access";
import { ledgerRoute } from "../../../../../../../modules/ledger/ledger-route-support";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type Ctx = { params: Promise<{ businessId: string; headingId: string }> };
const schema = z.object({ accountKey: z.string().nullable() }).strict();

/** Maps a template heading to an account, or removes the mapping with `null`. */
export async function PUT(request: Request, context: Ctx) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  return ledgerRoute(context, request, async ({ actor, params, body }) => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new LedgerServiceError("INVALID_REQUEST");
    await mapHeading(params.businessId as BusinessId, params.headingId, parsed.data.accountKey, actor);
  }, { body: true });
}
