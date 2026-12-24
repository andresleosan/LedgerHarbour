import { z } from "zod";

import { issueSalesInvoice, listSalesInvoices } from "../../../../../../modules/sales/invoices";
import { handle, type RouteContext } from "../../../../../../modules/sales/route-support";
import { MAX_PREVIOUS_KEYS } from "../../../../../../modules/shared/client-key";

const TREATMENTS = ["standard", "zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"] as const;
const schema = z.object({
  customerName: z.string(),
  contactId: z.string().nullable().optional(),
  issueDate: z.string(),
  taxPointDate: z.string().nullable().optional(),
  dueDate: z.string().nullable().optional(),
  reference: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  clientKey: z.string().optional(),
  previousKeys: z.array(z.string()).max(MAX_PREVIOUS_KEYS).optional(),
  lines: z.array(z.object({
    description: z.string(),
    quantity: z.string().optional(),
    netPence: z.number().int(),
    gstTreatment: z.enum(TREATMENTS).optional(),
    accountKey: z.string().optional(),
  }).strict()),
}).strict();

export const GET = (request: Request, context: RouteContext) =>
  handle(request, context, {}, ({ businessId, actor, deps }) => listSalesInvoices(businessId, actor, deps));

export const POST = (request: Request, context: RouteContext) =>
  handle(request, context, { schema, status: 201 }, ({ businessId, actor, body, deps }) => issueSalesInvoice(businessId, body, actor, deps));
