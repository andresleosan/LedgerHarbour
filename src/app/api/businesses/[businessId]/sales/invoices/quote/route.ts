import { quoteSalesInvoice } from "../../../../../../../modules/sales/invoices";
import { handle, type RouteContext } from "../../../../../../../modules/sales/route-support";

/** What the invoice being written would come to, GST included: `?date=2026-12-24&net=21000&net=5000`, each line in pence. */
export const GET = (request: Request, context: RouteContext) =>
  handle(request, context, {}, ({ businessId, actor, query, deps }) =>
    quoteSalesInvoice(businessId, { issueDate: query.get("date") ?? "", lines: query.getAll("net").map((net) => ({ netPence: /^\d{1,15}$/.test(net) ? Number(net) : -1 })) }, actor, deps));
