import { z } from "zod";

import { LedgerServiceError } from "../../../../../../modules/ledger/ledger-access";
import { ledgerRoute } from "../../../../../../modules/ledger/ledger-route-support";
import { ensureStandardHeadings } from "../../../../../../modules/ledger/standard-headings";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type Ctx = { params: Promise<{ businessId: string }> };
const schema = z.object({ locale: z.enum(["en", "es"]) }).strict();

/** Gives a business without a workbook the standard categories; a business with headings keeps its own. */
export async function POST(request: Request, context: Ctx) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  return ledgerRoute(context, request, async ({ actor, params, body }) => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new LedgerServiceError("INVALID_REQUEST");
    return ensureStandardHeadings(params.businessId as BusinessId, parsed.data.locale, actor);
  }, { body: true });
}
