import { parsePounds } from "../accounting/money";
import { bankFor } from "../bank/payment-lines";
import { PURCHASE_SOURCE } from "../purchases/open-items";
import { LedgerError } from "../ledger/contract";
import type { Allocation, AllocationWriter } from "../registry/contract";
import { resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { requireBusinessCapability, resolveInvoiceDependencies, restoreInvoice } from "./invoice-payment-service";
import { getInvoice, INVOICE_ERROR_CODES, InvoiceError, resolvePurchases, writeInvoiceMovements, type Invoice } from "./invoice-service";
import type { InvoiceId } from "./ocr-provider";
import { leaveJoined, periodDone, tellOutOfBooks, unlearn, type LeftWithIt, type UndoApprovalDependencies } from "./undo-approval";

export type CorrectInvoiceDependencies = UndoApprovalDependencies & { allocationWriter: AllocationWriter };

export interface CorrectionRequest {
  /** `updatedAt` of the invoice the person was looking at: one changed since is refused. */
  seen?: string;
  /** They were told that a bank line pays it and want that line back in «Por revisar». */
  releaseBank?: boolean;
}

/**
 * «Corregir»: an approved invoice goes back to review with its details and its paper, to be put right and approved again. It
 * is the same invoice all along, so there are never two of it: the ledger cancels its entries on their own day and the next
 * approval writes new ones. One that was voided or discarded comes back the same way. The payment is taken out with it and
 * kept only as the answer proposed next time. A closed or filed period refuses it, as does a bank line somebody matched with
 * it later, unless the person lets go of the line; one its approval joined goes with it. Asked twice, the second changes nothing.
 */
export async function correctInvoice(invoiceId: InvoiceId, actor: OnboardingActor, input: CorrectInvoiceDependencies, request: CorrectionRequest = {}): Promise<Invoice> {
  const resolved = resolveInvoiceDependencies(input);
  const actorId = await resolveOnboardingActor(resolved.tenancyRepository, actor);
  const seen = await getInvoice(invoiceId, actorId, input);
  const { businessId } = seen;
  await requireBusinessCapability(resolved.tenancyRepository, businessId, actorId, "edit_finance");
  if (seen.reviewState !== "approved") return seen.voidedAt ? restoreInvoice(invoiceId, actorId, input) : seen;
  if (request.seen !== undefined && request.seen !== seen.updatedAt) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
  const { purchases } = await resolvePurchases(input);

  const refuseIfPeriodDone = async (invoice: Invoice, parts?: readonly Allocation[]) => {
    // A voided one has nothing left in the books to take out.
    const done = invoice.voidedAt ? null : await periodDone(invoice, resolved, input.obligations, parts);
    if (done) throw new InvoiceError(INVOICE_ERROR_CODES[done === "filed" ? "CORRECTION_FILED" : "CORRECTION_CLOSED"]);
  };
  const bank = await bankFor(resolved.money, resolved.bank);
  const matched = () => input.allocations.forItem(businessId, PURCHASE_SOURCE, invoiceId);
  await refuseIfPeriodDone(seen);
  // One line, all of it, paid the whole invoice: the next approval asks about it (lineBefore in invoice-service.ts).
  const [part, ...more] = await matched();
  const line = part && more.length === 0 && seen.paymentStatus === "paid" ? await resolved.money.findMovement(part.movementId, businessId) : null;
  const leftLine = line && parsePounds(line.amount) === part.amountPence ? line.id : undefined;
  // The line goes back to «Por revisar» first, in its own write: if what follows is refused, the invoice is only not paid yet.
  if (request.releaseBank || seen.voidedAt) {
    const parts = (await matched()).filter((part) => seen.voidedAt || part.id !== seen.beforeApproval?.approval?.joined);
    for (const part of parts) if (await resolved.ledger.isLocked(businessId, part.date)) throw new InvoiceError(INVOICE_ERROR_CODES.CORRECTION_CLOSED);
    for (const movementId of new Set(parts.map((part) => part.movementId))) {
      await input.allocationWriter.allocate(businessId, movementId, [{ source: PURCHASE_SOURCE, itemId: invoiceId, amountPence: 0 }], actorId);
    }
  }

  const reopen = async (tenancy: OnboardingRepository): Promise<{ invoice: Invoice; left: LeftWithIt | null }> => {
    const latest = await resolved.invoices.findById(invoiceId);
    if (!latest) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_NOT_FOUND);
    if (latest.reviewState !== "approved") return { invoice: latest, left: null };
    if (Boolean(latest.voidedAt) !== Boolean(seen.voidedAt)) throw new InvoiceError(INVOICE_ERROR_CODES.REPOSITORY_CONFLICT);
    const approval = latest.beforeApproval?.approval;
    const parts = await matched();
    if (parts.some((part) => part.id !== approval?.joined)) throw new InvoiceError(INVOICE_ERROR_CODES.CORRECTION_BANK);
    await refuseIfPeriodDone(latest, parts);

    const payments = (await resolved.money.listInvoiceMovements(businessId, latest.id)).map((movement) => movement.id);
    const released = await leaveJoined(businessId, approval, parts, bank);
    if (!latest.voidedAt) {
      await writeInvoiceMovements(resolved, tenancy, actorId, latest, { status: "unpaid" });
      if (purchases && approval) await unlearn(latest, approval, resolved, purchases);
    }
    const { paymentStatus, paidAccountId, paidOn, amountDebited } = latest;
    const at = new Date(Math.max(Date.now(), Date.parse(latest.updatedAt) + 1)).toISOString();
    const saved = await resolved.invoices.updateIfUnchanged({
      ...latest, beforeApproval: undefined, approvedBy: undefined, reviewState: "needs_review", voidedAt: null,
      // The number its approval took from the supplier is looked up again: the supplier may be what is wrong.
      ...(approval ? { supplierGstNumber: approval.supplierGstNumber } : {}),
      ...(paymentStatus ? { correctedFrom: { paymentStatus, paidAccountId: paidAccountId ?? null, paidOn: paidOn ?? null, amountDebited: amountDebited ?? null } } : {}),
      paymentStatus: null, paidAccountId: null, paidOn: null, amountDebited: null, ...(leftLine ? { leftLine } : {}), updatedAt: at,
    }, "approved", latest.updatedAt);
    if (!await resolved.documentRepository.setStatusIf(saved.documentId, "approved", "needs_review")) throw new InvoiceError(INVOICE_ERROR_CODES.DOCUMENT_NOT_FOUND);
    await tenancy.appendAuditEvent({ businessId, actorId, type: "invoice_reopened", entityId: saved.id });
    return { invoice: saved, left: latest.voidedAt ? null : { payments, released } };
  };

  // Money first, then bank, invoice and tenancy: the lock order of the approval.
  const { invoice, left } = await resolved.money.transaction(async () => {
    await resolved.money.lockYears(businessId);
    const told = async (tenancy: OnboardingRepository) => {
      try {
        return await reopen(tenancy);
      } catch (error) {
        const closed = error instanceof LedgerError || (error instanceof InvoiceError && error.code === INVOICE_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
        throw closed ? new InvoiceError(INVOICE_ERROR_CODES.CORRECTION_CLOSED) : error;
      }
    };
    return bank.transaction(() => {
      if (resolved.transaction) return resolved.transaction(told);
      return resolved.invoices.transaction(() => resolved.tenancyRepository.transaction(told));
    });
  });
  if (left) await tellOutOfBooks(invoice, left, actorId, resolved.tenancyRepository);
  return invoice;
}
