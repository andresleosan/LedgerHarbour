import { z } from "zod";

import { issueCreditNote } from "../../../../../../../../modules/sales/invoices";
import { handle, type RouteContext } from "../../../../../../../../modules/sales/route-support";

const schema = z.object({ clientKey: z.string().optional(), date: z.string(), creditPence: z.number().int().optional(), reason: z.string().nullable().optional() }).strict();

export const POST = (request: Request, context: RouteContext<"invoiceId">) =>
  handle(request, context, { schema, status: 201 }, async ({ businessId, actor, body, deps }) => issueCreditNote(businessId, (await context.params).invoiceId, body, actor, deps));
