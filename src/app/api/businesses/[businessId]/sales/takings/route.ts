import { z } from "zod";

import { listTakings, recordTakings } from "../../../../../../modules/sales/takings";
import { handle, type RouteContext } from "../../../../../../modules/sales/route-support";
import { MAX_PREVIOUS_KEYS } from "../../../../../../modules/shared/client-key";

const TREATMENTS = ["standard", "zero_rated", "exempt", "outside_scope"] as const;
const schema = z.object({
  date: z.string(),
  cashAccountId: z.string().optional(),
  headingId: z.string().optional(),
  clientKey: z.string().optional(),
  previousKeys: z.array(z.string()).max(MAX_PREVIOUS_KEYS).optional(),
  rows: z.array(z.object({
    method: z.enum(["cash", "card", "transfer", "other"]),
    kind: z.enum(["sales", "service_charge", "tip", "deposit"]).optional(),
    grossPence: z.number().int(),
    gstTreatment: z.enum(TREATMENTS).optional(),
    serviceChargeCompulsory: z.boolean().optional(),
    serviceChargePassedToStaff: z.string().optional(),
    notes: z.string().nullable().optional(),
  }).strict()),
}).strict();

export const GET = (request: Request, context: RouteContext) =>
  handle(request, context, {}, ({ businessId, actor, deps }) => listTakings(businessId, actor, deps));

export const POST = (request: Request, context: RouteContext) =>
  handle(request, context, { schema, status: 201 }, ({ businessId, actor, body, deps }) => recordTakings(businessId, body, actor, deps));
