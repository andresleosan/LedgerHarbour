import { z } from "zod";

import { handle, type RouteContext } from "../../../../../../../modules/sales/route-support";
import { importSettlementCsv } from "../../../../../../../modules/sales/settlements";

const schema = z.object({ provider: z.string(), csv: z.string() }).strict();

export const POST = (request: Request, context: RouteContext) =>
  handle(request, context, { schema }, ({ businessId, actor, body, deps }) => importSettlementCsv(businessId, body, actor, deps));
