import { ANSWERED } from "../accounting/money-repository";
import { bankFor } from "../bank/payment-lines";
import type { BankRepository } from "../bank/repository";
import { PURCHASE_SOURCE } from "../purchases/open-items";
import { survivingContact, type PurchasesRepository } from "../purchases/repository";
import { LedgerError } from "../ledger/contract";
import type { ProfileRepository } from "../profile/repository";
import { emit, type Allocation, type AllocationReader } from "../registry/contract";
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

/** The period of an approved invoice, or of its payment, or of the `parts` of bank lines on it, or of the line of the bank its payment answered: closed or locked, already filed, or null when it is still open. */
export async function periodDone(invoice: Invoice, resolved: InvoiceTransactionDependencies, obligations: UndoApprovalDependencies["obligations"], parts: readonly Allocation[] = []): Promise<"closed" | "filed" | null> {
  const { businessId } = invoice;
  const answered = (await resolved.money.listInvoiceMovements(businessId, invoice.id)).map((movement) => ANSWERED.exec(movement.sourceRef ?? "")?.[1]);
  const dates = [invoice.invoiceDate, invoice.paidOn, ...answered, ...parts.map((part) => part.date)].filter((date): date is string => typeof date === "string");
  const covers = (from: string, to: string) => dates.some((date) => from <= date && date <= to);
  if ((await resolved.money.listYears(businessId)).some((year) => year.status === "closed" && covers(year.startDate, year.endDate))) return "closed";
  const filed = (await obligations.listPeriods(businessId, { from: "0001-01-01", to: "9999-12-31" }))
    .some((period) => MADE_FROM_BOOKS.has(period.kind) && (period.status === "filed" || period.status === "paid") && period.periodStart && period.periodEnd && covers(period.periodStart, period.periodEnd));
  if (filed) return "filed";
  for (const date of dates) if (await resolved.ledger.isLocked(businessId, date)) return "closed";
  return null;
}

/**
 * The approval itself may have joined the invoice to a payment already in the books (payInvoice in invoice-service.ts). Only
 * that goes with it, and the movement is then as it was, in its category if it had one. Returns the movements let go, whose
 * entries are posted again once all is saved.
 */
export async function leaveJoined(businessId: Invoice["businessId"], approval: BeforeApproval["approval"], parts: readonly Allocation[], bank: BankRepository): Promise<string[]> {
  const own = parts.filter((part) => approval?.joined?.includes(part.id));
  for (const part of own) await bank.deleteAllocation(businessId, part.id);
  return own.map((part) => part.movementId);
}

/** Refuses when something already stands on this approval: what comes after is told by its own code, and voiding is still there. */
async function refuseIfBuiltUpon(invoice: Invoice, approval: NonNullable<BeforeApproval["approval"]>, resolved: InvoiceTransactionDependencies, tenancy: OnboardingRepository, input: UndoApprovalDependencies): Promise<void> {
  const { businessId } = invoice;
  const refuse = (code: "UNDO_BANK" | "UNDO_PERIOD" | "UNDO_ASSET") => { throw new InvoiceError(INVOICE_ERROR_CODES[code]); };
  if (approval.asset) refuse("UNDO_ASSET");

  if ((await input.allocations.forItem(businessId, PURCHASE_SOURCE, invoice.id)).some((part) => !approval.joined?.includes(part.id))) refuse("UNDO_BANK");
  for (const movement of await resolved.money.listInvoiceMovements(businessId, invoice.id)) {
    if (movement.transferGroupId !== null || (await input.allocations.forMovement(businessId, movement.id)).length > 0) refuse("UNDO_BANK");
  }
  // A statement brought in since then took a payment already recorded for the bank's own line and stored nothing: without this
  // payment that line would be in no book. One paid by the bank's own line has none to lose.
  if (invoice.paymentStatus === "paid" && !approval.joined && (await tenancy.listAuditEvents(businessId)).some((event) =>
    event.type === "statement_imported" && event.entityId === invoice.paidAccountId && event.createdAt >= approval.at && Number(event.metadata?.alreadyRecorded ?? 0) > 0)) refuse("UNDO_BANK");

  if (await periodDone(invoice, resolved, input.obligations)) refuse("UNDO_PERIOD");
}

/** What leaves the books with an approval: the payments it wrote, and the movements it had joined, which stay on their own. */
export interface LeftWithIt { payments: string[]; released: string[] }

/** Told once it is saved: the ledger takes out the invoice's entries and, one by one, those of the payments that went with it, whatever their date. */
export async function tellOutOfBooks(invoice: Pick<Invoice, "id" | "businessId">, { payments, released }: LeftWithIt, actorId: UserId, tenancy: OnboardingRepository): Promise<void> {
  await emit({ kind: "invoice_approval_undone", businessId: invoice.businessId, invoiceId: invoice.id }, actorId, { tenancy });
  for (const movementId of payments) await emit({ kind: "movement_deleted", businessId: invoice.businessId, movementId }, actorId, { tenancy });
  for (const movementId of released) await emit({ kind: "movement_allocated", businessId: invoice.businessId, movementId }, actorId, { tenancy });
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

  const bank = await bankFor(resolved.money, resolved.bank);

  const undo = async (tenancy: OnboardingRepository): Promise<{ invoice: Invoice; left: LeftWithIt | null }> => {
    const latest = await resolved.invoices.findById(invoiceId);
    if (!latest) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_NOT_FOUND);
    if (latest.reviewState !== "approved") return { invoice: latest, left: null };
    if (latest.voidedAt) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_VOIDED);
    const before = latest.beforeApproval;
    const approval = before?.approval;
    if (!approval || approvedAt !== approval.at || latest.updatedAt !== approval.at) throw new InvoiceError(INVOICE_ERROR_CODES.UNDO_CHANGED);
    if (Date.now() - Date.parse(approval.at) > UNDO_APPROVAL_MS) throw new InvoiceError(INVOICE_ERROR_CODES.UNDO_EXPIRED);
    await refuseIfBuiltUpon(latest, approval, resolved, tenancy, input);

    const payments = (await resolved.money.listInvoiceMovements(latest.businessId, latest.id)).map((movement) => movement.id);
    const restored = await writeInvoiceMovements(resolved, tenancy, actorId as UserId, latest, { status: "unpaid" });
    const released = await leaveJoined(latest.businessId, approval, await input.allocations.forItem(latest.businessId, PURCHASE_SOURCE, latest.id), bank);
    released.push(...restored);
    if (purchases) await unlearn(latest, approval, resolved, purchases);
    // Never the same instant as the approval: that instant is what names it.
    const at = new Date(Math.max(Date.now(), Date.parse(approval.at) + 1)).toISOString();
    const saved = await resolved.invoices.updateIfUnchanged({
      ...latest, beforeApproval: undefined, approvedBy: undefined, ...(before.noCurrency ? { currencyReference: null } : {}), reviewState: before.reviewState, confidenceData: before.confidenceData,
      supplierGstNumber: approval.supplierGstNumber, paymentStatus: null, paidAccountId: null, paidOn: null, amountDebited: null, ...(released.length > 0 ? { leftLine: released.join(" ") } : {}), updatedAt: at,
    }, "approved", latest.updatedAt);
    await resolved.codings.replace(saved.businessId, saved.id, before.coding, at);
    if (purchases && before.lines) await purchases.replaceInvoiceLines(saved.businessId, saved.id, before.lines, at);
    if (!await resolved.documentRepository.setStatusIf(saved.documentId, "approved", approval.documentStatus)) throw new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
    await tenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: "invoice_approval_undone", entityId: saved.id });
    return { invoice: saved, left: { payments, released } };
  };

  // Money first, then bank, invoice and tenancy: the lock order of the approval.
  const { invoice, left } = await resolved.money.transaction(async () => {
    await resolved.money.lockYears(seen.businessId);
    const told = async (tenancy: OnboardingRepository) => {
      try {
        return await undo(tenancy);
      } catch (error) {
        const closed = error instanceof LedgerError || (error instanceof InvoiceError && error.code === INVOICE_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
        throw closed ? new InvoiceError(INVOICE_ERROR_CODES.UNDO_PERIOD) : error;
      }
    };
    return bank.settling(seen.businessId, () => {
      if (resolved.transaction) return resolved.transaction(told);
      return resolved.invoices.transaction(() => resolved.tenancyRepository.transaction(told));
    });
  });
  if (left) await tellOutOfBooks(invoice, left, actorId as UserId, resolved.tenancyRepository);
  return invoice;
}
