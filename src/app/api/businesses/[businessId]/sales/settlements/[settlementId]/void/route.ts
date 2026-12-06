import { z } from "zod";

import { handle, type RouteContext } from "../../../../../../../../modules/sales/route-support";
import { voidSettlement } from "../../../../../../../../modules/sales/settlements";

const schema = z.object({ date: z.string().optional() }).strict();

export const POST = (request: Request, context: RouteContext<"settlementId">) =>
  handle(request, context, { schema }, async ({ businessId, actor, body, deps }) => voidSettlement(businessId, (await context.params).settlementId, body, actor, deps));
