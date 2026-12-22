import { NextResponse } from "next/server";
import { z } from "zod";

import { createStatementAi } from "../../../../../modules/ai/statement-ai";
import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { suggestInvoiceCategory } from "../../../../../modules/invoices/category-suggestion";
import { invoiceErrorResponse, invoiceRouteDependencies, readInvoiceJson } from "../../../../../modules/invoices/invoice-route-support";
import type { InvoiceId } from "../../../../../modules/invoices/ocr-provider";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";

type RouteContext = { params: Promise<{ invoiceId: string }> };
const body = z.object({ locale: z.enum(["en", "es"]) }).strict();

/** The category the model proposes for an invoice; null when it has none. Nothing is applied. */
export async function POST(request: Request, context: RouteContext) {
  const identity = await getCurrentIdentity();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  const parsed = body.safeParse(await readInvoiceJson(request));
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_CATEGORY_REQUEST", message: "The category request is invalid." } }, { status: 400 });
  try {
    const persistence = getPersistenceContext();
    return NextResponse.json(await suggestInvoiceCategory((await context.params).invoiceId as InvoiceId, parsed.data.locale, identity, {
      ...invoiceRouteDependencies(), purchases: persistence.purchasesRepository, profileReader: persistence.profileReader, ai: createStatementAi(process.env, persistence.workerQueue),
    }));
  } catch (error) { return invoiceErrorResponse(error); }
}
