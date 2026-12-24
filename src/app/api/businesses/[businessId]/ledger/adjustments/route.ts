import { z } from "zod";

import { LedgerServiceError } from "../../../../../../modules/ledger/ledger-access";
import { ledgerRoute } from "../../../../../../modules/ledger/ledger-route-support";
import { repeatableFields } from "../../../../../../modules/accounting/money-route-support";
import { recordAdjustment } from "../../../../../../modules/ledger/ledger-service";
import type { BusinessId } from "../../../../../../modules/tenancy/types";
import { refuseReadOnlyMember } from "../../../../../../modules/permissions/read-only-guard";

type Ctx = { params: Promise<{ businessId: string }> };

const common = { date: z.string(), amountPence: z.number().int().positive(), explanation: z.string(), documentId: z.string().optional(), ...repeatableFields };
const schema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("move"), fromAccount: z.string(), toAccount: z.string(), ...common }).strict(),
  z.object({ kind: z.literal("off_bank"), account: z.string(), direction: z.enum(["cost", "income"]), ...common }).strict(),
]);

/** "Move an amount from one category to another" and "record something that is not in the bank". */
export async function POST(request: Request, context: Ctx) {
  const readOnly = await refuseReadOnlyMember(context);
  if (readOnly) return readOnly;
  return ledgerRoute(context, request, async ({ actor, params, body }) => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new LedgerServiceError("INVALID_REQUEST");
    return recordAdjustment(params.businessId as BusinessId, parsed.data, actor);
  }, { status: 201, body: true });
}
