import { PURCHASE_SOURCE } from "../purchases/open-items";
import { survivingContact, type PurchasesRepository } from "../purchases/repository";
import { LedgerError } from "../ledger/contract";
import type { ProfileRepository } from "../profile/repository";
import { emit, type AllocationReader } from "../registry/contract";
import { resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import type { UserId } from "../tenancy/types";
import { requireBusinessCapability, resolveInvoiceDependencies } from "./invoice-payment-service";
import {
  getInvoice, INVOICE_ERROR_CODES, InvoiceError, resolvePurchases, supplierLesson, writeInvoiceMovements,
  type BeforeApproval, type Invoice, type InvoiceDependencies, type InvoicePayment, type InvoiceTransactionDependencies,
} from "./invoice-service";
import type { InvoiceId } from "./ocr-provider";

/**
 * How long an approval can be undone. The screen offers it for 12 seconds (ACTION_MS in ui/primitives/Toast.tsx), longer
 * while it is pointed at, and for a whole group only once its last invoice is in: the first one is by then a minute old.
 */
export const UNDO_APPROVAL_MS = 2 * 60 * 1000;

export type UndoApprovalDependencies = InvoiceDependencies & {
  allocations: AllocationReader;
  /** Where a return is recorded as filed. */
  obligations: Pick<ProfileRepository, "listPeriods">;
};

/** The returns and accounts made from the books. */
const MADE_FROM_BOOKS: ReadonlySet<string> = new Set(["gst_return", "personal_return", "corporate_return", "accounts_approval"]);

/** The period of an approved invoice, or of its payment: closed or locked, already filed, or null when it is still open. */
export async function periodDone(invoice: Invoice, resolved: InvoiceTransactionDependencies, obligations: UndoApprovalDependencies["obligations"]): Promise<"closed" | "filed" | null> {
  const { businessId } = invoice;
  const dates = [invoice.invoiceDate, invoice.paidOn].filter((date): date is string => typeof date === "string");
  const covers = (from: string, to: string) => dates.some((date) => from <= date && date <= to);
  if ((await resolved.money.listYears(businessId)).some((year) => year.status === "closed" && covers(year.startDate, year.endDate))) return "closed";
  const filed = (await obligations.listPeriods(businessId, { from: "0001-01-01", to: "9999-12-31" }))
    .some((period) => MADE_FROM_BOOKS.has(period.kind) && (period.status === "filed" || period.status === "paid") && period.periodStart && period.periodEnd && covers(period.periodStart, period.periodEnd));
  if (filed) return "filed";
  for (const date of dates) if (await resolved.ledger.isLocked(businessId, date)) return "closed";
  return null;
}

/** Refuses when something already stands on this approval: what comes after is told by its own code, and voiding is still there. */
async function refuseIfBuiltUpon(invoice: Invoice, approval: NonNullable<BeforeApproval["approval"]>, resolved: InvoiceTransactionDependencies, tenancy: OnboardingRepository, input: UndoApprovalDependencies): Promise<void> {
  const { businessId } = invoice;
  const refuse = (code: "UNDO_BANK" | "UNDO_PERIOD" | "UNDO_ASSET") => { throw new InvoiceError(INVOICE_ERROR_CODES[code]); };
  if (approval.asset) refuse("UNDO_ASSET");

  if ((await input.allocations.forItem(businessId, PURCHASE_SOURCE, invoice.id)).length > 0) refuse("UNDO_BANK");
  for (const movement of await resolved.money.listInvoiceMovements(businessId, invoice.id)) {
    if (movement.transferGroupId !== null || (await input.allocations.forMovement(businessId, movement.id)).length > 0) refuse("UNDO_BANK");
  }
  // A statement brought in since then took a payment already recorded for the bank's own line and stored nothing: without this
  // payment that line would be in no book.
  if (invoice.paymentStatus === "paid" && (await tenancy.listAuditEvents(businessId)).some((event) =>
    event.type === "statement_imported" && event.entityId === invoice.paidAccountId && event.createdAt >= approval.at && Number(event.metadata?.alreadyRecorded ?? 0) > 0)) refuse("UNDO_BANK");

  if (await periodDone(invoice, resolved, input.obligations)) refuse("UNDO_PERIOD");
}

/** Told once it is saved: the ledger takes out the invoice's entries and, one by one, those of the payments that went with it, whatever their date. */
export async function tellOutOfBooks(invoice: Pick<Invoice, "id" | "businessId">, payments: readonly string[], actorId: UserId, tenancy: OnboardingRepository): Promise<void> {
  await emit({ kind: "invoice_approval_undone", businessId: invoice.businessId, invoiceId: invoice.id }, actorId, { tenancy });
  for (const movementId of payments) await emit({ kind: "movement_deleted", businessId: invoice.businessId, movementId }, actorId, { tenancy });
}

/** The supplier forgets what only this approval taught it: a mistaken category would file its next invoices by itself. */
export async function unlearn(invoice: Invoice, approval: NonNullable<BeforeApproval["approval"]>, resolved: InvoiceTransactionDependencies, purchases: PurchasesRepository): Promise<void> {
  if (!invoice.contactId || approval.taught.length === 0) return;
  const alsoApproved = (await resolved.invoices.listByBusinessId(invoice.businessId))
    .some((other) => other.id !== invoice.id && other.contactId === invoice.contactId && other.reviewState === "approved" && !other.voidedAt);
  if (alsoApproved) return;
  const contact = await survivingContact(purchases, invoice.businessId, invoice.contactId);
  if (!contact) return;
  const payment = (invoice.paymentStatus === "paid" ? { status: "paid", accountId: invoice.paidAccountId } : { status: "unpaid" }) as InvoicePayment;
  const lesson = supplierLesson({ supplierGstNumber: approval.supplierGstNumber }, await resolved.codings.list(invoice.businessId, invoice.id), payment);
  const forgotten = approval.taught.filter((key) => contact[key] === lesson[key]);
  if (forgotten.length > 0) await purchases.updateContact({ ...contact, ...Object.fromEntries(forgotten.map((key) => [key, null])), updatedAt: new Date().toISOString() });
}

/**
 * «Deshacer»: an approval made a moment ago goes back to «Por revisar» as it stood before the tap, with its movements and its
 * payment taken out. `approvedAt` is the invoice's `updatedAt` as the approval left it, so it can only undo that approval:
 * one asked for twice, or whose answer was lost, finds it undone and changes nothing, and one that comes late never undoes a
 * second approval. The books are held while it looks, so nothing is matched with the invoice in the meantime.
 */
export async function undoInvoiceApproval(invoiceId: InvoiceId, approvedAt: string, actor: OnboardingActor, input: UndoApprovalDependencies): Promise<Invoice> {
  const resolved = resolveInvoiceDependencies(input);
  const actorId = await resolveOnboardingActor(resolved.tenancyRepository, actor);
  const seen = await getInvoice(invoiceId, actorId, input);
  await requireBusinessCapability(resolved.tenancyRepository, seen.businessId, actorId, "edit_finance");
  if (seen.reviewState !== "approved") return seen;
  const { purchases } = await resolvePurchases(input);

  const undo = async (tenancy: OnboardingRepository): Promise<{ invoice: Invoice; undone: boolean; payments: string[] }> => {
    const latest = await resolved.invoices.findById(invoiceId);
    if (!latest) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_NOT_FOUND);
    if (latest.reviewState !== "approved") return { invoice: latest, undone: false, payments: [] };
    if (latest.voidedAt) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_VOIDED);
    const before = latest.beforeApproval;
    const approval = before?.approval;
    if (!approval || approvedAt !== approval.at || latest.updatedAt !== approval.at) throw new InvoiceError(INVOICE_ERROR_CODES.UNDO_CHANGED);
    if (Date.now() - Date.parse(approval.at) > UNDO_APPROVAL_MS) throw new InvoiceError(INVOICE_ERROR_CODES.UNDO_EXPIRED);
    await refuseIfBuiltUpon(latest, approval, resolved, tenancy, input);

    const payments = (await resolved.money.listInvoiceMovements(latest.businessId, latest.id)).map((movement) => movement.id);
    await writeInvoiceMovements(resolved, tenancy, actorId as UserId, latest, { status: "unpaid" });
    if (purchases) await unlearn(latest, approval, resolved, purchases);
    // Never the same instant as the approval: that instant is what names it.
    const at = new Date(Math.max(Date.now(), Date.parse(approval.at) + 1)).toISOString();
    const saved = await resolved.invoices.updateIfUnchanged({
      ...latest, beforeApproval: undefined, approvedBy: undefined, ...(before.noCurrency ? { currencyReference: null } : {}), reviewState: before.reviewState, confidenceData: before.confidenceData,
      supplierGstNumber: approval.supplierGstNumber, paymentStatus: null, paidAccountId: null, paidOn: null, amountDebited: null, updatedAt: at,
    }, "approved", latest.updatedAt);
    await resolved.codings.replace(saved.businessId, saved.id, before.coding, at);
    if (purchases && before.lines) await purchases.replaceInvoiceLines(saved.businessId, saved.id, before.lines, at);
    if (!await resolved.documentRepository.setStatusIf(saved.documentId, "approved", approval.documentStatus)) throw new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
    await tenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: "invoice_approval_undone", entityId: saved.id });
    return { invoice: saved, undone: true, payments };
  };

  // Money first, then invoice and tenancy: the lock order of the approval.
  const { invoice, undone, payments } = await resolved.money.transaction(async () => {
    await resolved.money.lockYears(seen.businessId);
    const told = async (tenancy: OnboardingRepository) => {
      try {
        return await undo(tenancy);
      } catch (error) {
        const closed = error instanceof LedgerError || (error instanceof InvoiceError && error.code === INVOICE_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
        throw closed ? new InvoiceError(INVOICE_ERROR_CODES.UNDO_PERIOD) : error;
      }
    };
    if (resolved.transaction) return resolved.transaction(told);
    return resolved.invoices.transaction(() => resolved.tenancyRepository.transaction(told));
  });
  if (undone) await tellOutOfBooks(invoice, payments, actorId as UserId, resolved.tenancyRepository);
  return invoice;
}
