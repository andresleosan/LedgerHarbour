import { getSalesInvoice } from "../../../../../../../modules/sales/invoices";
import { handle, type RouteContext } from "../../../../../../../modules/sales/route-support";

export const GET = async (request: Request, context: RouteContext<"invoiceId">) =>
  handle(request, context, {}, async ({ businessId, actor, deps }) => getSalesInvoice(businessId, (await context.params).invoiceId, actor, deps));
