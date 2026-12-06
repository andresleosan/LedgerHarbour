import { z } from "zod";

import { writeOffInvoice } from "../../../../../../../../modules/sales/bad-debts";
import { handle, type RouteContext } from "../../../../../../../../modules/sales/route-support";

const schema = z.object({ date: z.string() }).strict();

export const POST = (request: Request, context: RouteContext<"invoiceId">) =>
  handle(request, context, { schema }, async ({ businessId, actor, body, deps }) => writeOffInvoice(businessId, (await context.params).invoiceId, body, actor, deps));
