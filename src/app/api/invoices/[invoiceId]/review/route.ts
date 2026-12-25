import { NextResponse } from "next/server";
import { z } from "zod";

import { getCurrentIdentity } from "../../../../../modules/auth/session";
import { approveInvoice, getInvoiceReview, updateInvoiceDraft } from "../../../../../modules/invoices/invoice-review-service";
import { InvoiceError, invoiceErrorBody, invoiceErrorStatus, INVOICE_KINDS, MAX_CODING_LINES } from "../../../../../modules/invoices/invoice-service";
import type { InvoiceId } from "../../../../../modules/invoices/ocr-provider";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";
import { readBoundedInvoiceJson } from "../../../../../modules/invoices/invoice-route-support";
import { paymentSchema } from "../../../../../modules/invoices/review-validation";
import { LedgerError } from "../../../../../modules/ledger/contract";

type RouteContext = { params: Promise<{ invoiceId: string }> };
const REVIEW_FIELD_MAX_LENGTH = 2000;
const reviewField = z.string().max(REVIEW_FIELD_MAX_LENGTH);

const fields = z.object({
  supplier: reviewField.nullable().optional(), invoiceNumber: reviewField.nullable().optional(), invoiceDate: reviewField.nullable().optional(), dueDate: reviewField.nullable().optional(), subtotal: reviewField.nullable().optional(), taxAmount: reviewField.nullable().optional(), total: reviewField.nullable().optional(), currencyReference: reviewField.nullable().optional(), expenseCategoryReference: reviewField.nullable().optional(), notes: reviewField.nullable().optional(),
  kind: z.enum(INVOICE_KINDS).optional(),
  // The person chose `currencyReference` for a paper that is not in pounds (LH-082); otherwise it is only what the screen had.
  currencyChosen: z.boolean().optional(),
  // `updatedAt` of the invoice as the person saw it.
  seen: z.string().max(40).optional(),
  // This save comes with the tap that approves it, so «Deshacer» goes back to before it.
  approving: z.literal(true).optional(),
  coding: z.array(z.object({
    headingId: z.string().min(1).max(200), amount: z.string().max(20),
    gstTreatment: z.enum(["standard", "zero_rated", "exempt", "outside_scope", "import_goods", "reverse_charge_services", "ise_supply", "unregistered_supplier"]).optional(),
    gstAmount: z.string().max(20).optional(), isAsset: z.boolean().optional(),
  }).strict()).max(MAX_CODING_LINES).optional(),
}).strict();
const patch = z.union([z.object({ action: z.literal("approve"), payment: paymentSchema.optional(), seen: z.string().max(40).optional() }).strict(), fields]).refine((value) => "action" in value || Object.keys(value).some((key) => key !== "seen" && key !== "approving"));

function responseFor(error: unknown): NextResponse {
  if (error instanceof InvoiceError) {
    return NextResponse.json(invoiceErrorBody(error), { status: invoiceErrorStatus(error.code) });
  }
  if (error instanceof LedgerError) return NextResponse.json({ error: { code: error.code, message: "That period is locked." } }, { status: 409 });
  return NextResponse.json({ error: { code: "INVOICE_REVIEW_FAILED", message: "The invoice review request could not be completed." } }, { status: 500 });
}

function noStore(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

async function actor() { return getCurrentIdentity(); }

export async function GET(_request: Request, context: RouteContext) {
  const identity = await actor();
  if (!identity) return noStore(NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 }));
  try {
    const persistence = getPersistenceContext();
    return noStore(NextResponse.json(await getInvoiceReview((await context.params).invoiceId as InvoiceId, identity, {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      invoices: persistence.invoiceRepository,
      codings: persistence.invoiceCodingRepository,
      headings: persistence.headingRepository,
      money: persistence.moneyRepository,
      bank: persistence.bankRepository,
      purchases: persistence.purchasesRepository,
      profileReader: persistence.profileReader,
      readerSettings: persistence.profileRepository,
      bank: persistence.bankRepository,
    })));
  } catch (error) { return noStore(responseFor(error)); }
}

export async function PATCH(request: Request, context: RouteContext) {
  const identity = await actor();
  if (!identity) return NextResponse.json({ error: { code: "IDENTITY_REQUIRED", message: "Sign in is required." } }, { status: 401 });
  let body: unknown;
  try { body = await readBoundedInvoiceJson(request); } catch { return NextResponse.json({ error: { code: "INVALID_INVOICE_REVIEW", message: "The invoice review request is invalid." } }, { status: 400 }); }
  const parsed = patch.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: { code: "INVALID_INVOICE_REVIEW", message: "The invoice review request is invalid." } }, { status: 400 });
  try {
    const invoiceId = (await context.params).invoiceId as InvoiceId;
    const persistence = getPersistenceContext();
    const dependencies = {
      tenancyRepository: persistence.tenancyRepository,
      documentRepository: persistence.documentRepository,
      invoices: persistence.invoiceRepository,
      transaction: persistence.transaction,
      codings: persistence.invoiceCodingRepository,
      headings: persistence.headingRepository,
      money: persistence.moneyRepository,
      ledger: persistence.ledgerStore,
      bank: persistence.bankRepository,
      purchases: persistence.purchasesRepository,
      profileReader: persistence.profileReader,
    };
    if ("action" in parsed.data) return NextResponse.json(await approveInvoice(invoiceId, identity, dependencies, parsed.data.payment, parsed.data.seen));
    const { coding, ...fieldChanges } = parsed.data;
    return NextResponse.json(await updateInvoiceDraft({ invoiceId, fields: fieldChanges, coding }, identity, dependencies));
  } catch (error) { return responseFor(error); }
}
