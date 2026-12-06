import { z } from "zod";

import { acceptBadDebtRelief } from "../../../../../../../../modules/sales/bad-debts";
import { handle, type RouteContext } from "../../../../../../../../modules/sales/route-support";

const schema = z.object({ date: z.string() }).strict();

export const POST = (request: Request, context: RouteContext<"invoiceId">) =>
  handle(request, context, { schema }, async ({ businessId, actor, body, deps }) => acceptBadDebtRelief(businessId, (await context.params).invoiceId, body, actor, deps));
