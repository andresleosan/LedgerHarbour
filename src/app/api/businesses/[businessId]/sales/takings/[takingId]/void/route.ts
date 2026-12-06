import { z } from "zod";

import { handle, type RouteContext } from "../../../../../../../../modules/sales/route-support";
import { voidTaking } from "../../../../../../../../modules/sales/takings";

const schema = z.object({ date: z.string().optional() }).strict();

export const POST = (request: Request, context: RouteContext<"takingId">) =>
  handle(request, context, { schema }, async ({ businessId, actor, body, deps }) => voidTaking(businessId, (await context.params).takingId, body, actor, deps));
