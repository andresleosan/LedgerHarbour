import { z } from "zod";

import { voidSalesInvoice } from "../../../../../../../../modules/sales/invoices";
import { handle, type RouteContext } from "../../../../../../../../modules/sales/route-support";

const schema = z.object({ date: z.string().optional() }).strict();

export const POST = (request: Request, context: RouteContext<"invoiceId">) =>
  handle(request, context, { schema }, async ({ businessId, actor, body, deps }) => voidSalesInvoice(businessId, (await context.params).invoiceId, body, actor, deps));
