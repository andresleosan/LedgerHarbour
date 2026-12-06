import { trialBalance } from "../../../../../../modules/ledger/ledger-service";
import { ledgerRoute } from "../../../../../../modules/ledger/ledger-route-support";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type Ctx = { params: Promise<{ businessId: string }> };

export async function GET(request: Request, context: Ctx) {
  const query = new URL(request.url).searchParams;
  return ledgerRoute(context, null, async ({ actor, params }) => {
    const rows = await trialBalance(params.businessId as BusinessId, { from: query.get("from") ?? undefined, to: query.get("to") ?? "" }, actor);
    return { rows: [...rows], unmappedHeadings: rows.unmappedHeadings };
  });
}
