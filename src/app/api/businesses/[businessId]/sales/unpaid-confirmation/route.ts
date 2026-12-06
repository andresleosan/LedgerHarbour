import { z } from "zod";

import { confirmUnpaidCustomers } from "../../../../../../modules/sales/checks";
import { handle, type RouteContext } from "../../../../../../modules/sales/route-support";

const schema = z.object({ from: z.string(), to: z.string() }).strict();

export const POST = (request: Request, context: RouteContext) =>
  handle(request, context, { schema }, async ({ businessId, actor, body, deps }) => {
    await confirmUnpaidCustomers(businessId, body, actor, deps);
    return { confirmed: true };
  });
