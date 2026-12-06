import { SOURCE_KINDS, type SourceKind } from "../../../../../../modules/ledger/contract";
import { listJournal } from "../../../../../../modules/ledger/ledger-service";
import { ledgerRoute } from "../../../../../../modules/ledger/ledger-route-support";
import { LedgerServiceError } from "../../../../../../modules/ledger/ledger-access";
import type { BusinessId } from "../../../../../../modules/tenancy/types";

type Ctx = { params: Promise<{ businessId: string }> };

/** The raw journal: every entry with its lines. Only a role holding `raw_journal` reads it. */
export async function GET(request: Request, context: Ctx) {
  const query = new URL(request.url).searchParams;
  return ledgerRoute(context, null, async ({ actor, params }) => {
    const kind = query.get("sourceKind");
    if (kind !== null && !(SOURCE_KINDS as readonly string[]).includes(kind)) throw new LedgerServiceError("INVALID_REQUEST");
    return listJournal(params.businessId as BusinessId, {
      from: query.get("from") ?? undefined,
      to: query.get("to") ?? undefined,
      account: query.get("account") ?? undefined,
      sourceKind: (kind as SourceKind | null) ?? undefined,
      sourceId: query.get("sourceId") ?? undefined,
    }, actor);
  });
}
