import { entriesBehind } from "../../../../../../modules/ledger/ledger-service";
import { ledgerRoute } from "../../../../../../modules/ledger/ledger-route-support";
import { LedgerServiceError } from "../../../../../../modules/ledger/ledger-access";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type Ctx = { params: Promise<{ businessId: string }> };

/** The entries behind one account's figure. */
export async function GET(request: Request, context: Ctx) {
  const query = new URL(request.url).searchParams;
  return ledgerRoute(context, null, async ({ actor, params }) => {
    const account = query.get("account");
    if (!account) throw new LedgerServiceError("INVALID_REQUEST");
    return entriesBehind(params.businessId as BusinessId, { account, from: query.get("from") ?? undefined, to: query.get("to") ?? undefined }, actor);
  });
}
