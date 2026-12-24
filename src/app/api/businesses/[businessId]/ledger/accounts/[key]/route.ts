import { z } from "zod";

import { renameAccount } from "../../../../../../../modules/ledger/chart-service";
import { LedgerServiceError } from "../../../../../../../modules/ledger/ledger-access";
import { ledgerRoute } from "../../../../../../../modules/ledger/ledger-route-support";
import { decoded } from "../../../../../../../modules/shared/decoded";
import type { BusinessId } from "../../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../../modules/permissions/read-only-guard";

type Ctx = { params: Promise<{ businessId: string; key: string }> };
const schema = z.object({ name: z.string() }).strict();

export async function PATCH(request: Request, context: Ctx) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  return ledgerRoute(context, request, async ({ actor, params, body }) => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new LedgerServiceError("INVALID_REQUEST");
    return renameAccount(params.businessId as BusinessId, decoded(params.key), parsed.data.name, actor);
  }, { body: true });
}
