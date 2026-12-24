import { z } from "zod";

import { handle, type RouteContext } from "../../../../../../modules/sales/route-support";
import { listSettlements, recordSettlement } from "../../../../../../modules/sales/settlements";
import { MAX_PREVIOUS_KEYS } from "../../../../../../modules/shared/client-key";

const schema = z.object({
  clientKey: z.string().optional(),
  previousKeys: z.array(z.string()).max(MAX_PREVIOUS_KEYS).optional(),
  date: z.string(),
  provider: z.string(),
  reference: z.string().nullable().optional(),
  grossPence: z.number().int(),
  feesPence: z.number().int().optional(),
  refundsPence: z.number().int().optional(),
}).strict();

export const GET = (request: Request, context: RouteContext) =>
  handle(request, context, {}, ({ businessId, actor, deps }) => listSettlements(businessId, actor, deps));

export const POST = (request: Request, context: RouteContext) =>
  handle(request, context, { schema, status: 201 }, ({ businessId, actor, body, deps }) => recordSettlement(businessId, body, actor, deps));
