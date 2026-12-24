import { readOnce } from "../../../../../../db/read-once";
import { trialBalance } from "../../../../../../modules/ledger/ledger-service";
import { ledgerRoute } from "../../../../../../modules/ledger/ledger-route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type Ctx = { params: Promise<{ businessId: string }> };

async function read(request: Request, context: Ctx) {
  const query = new URL(request.url).searchParams;
  return ledgerRoute(context, null, async ({ actor, params }) => {
    const rows = await trialBalance(params.businessId as BusinessId, { from: query.get("from") ?? undefined, to: query.get("to") ?? "" }, actor);
    return { rows: [...rows], unmappedHeadings: rows.unmappedHeadings };
  });
}

/** The whole answer asks the database each question once. */
export const GET = (request: Request, context: Ctx) => readOnce(() => read(request, context));
