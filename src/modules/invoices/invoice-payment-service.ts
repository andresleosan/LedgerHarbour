import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { requireOperationalMembership } from "../tenancy/business-lifecycle-service";
import { requireCapability } from "../permissions/authorize";
import type { BusinessId, UserId } from "../tenancy/types";
import { resolveDefaultMoneyRepository } from "../accounting/money-repository";
import { resolveDefaultHeadingRepository } from "../accounting/heading-service";
import { bankFor } from "../bank/payment-lines";
import {
  getInvoice,
  INVOICE_ERROR_CODES,
  InvoiceError,
  normalizePayment,
  paymentAudit,
  paymentFields,
  resolveDefaultDocumentRepository,
  resolveDefaultInvoiceRepository,
  payInvoice,
  writeInvoiceMovements,
  type Invoice,
  type InvoiceDependencies,
  type InvoiceKind,
  type InvoiceTransactionDependencies,
  type PaymentStatus,
} from "./invoice-service";
import { LedgerError } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import { resolveInvoiceCodingRepository } from "./invoice-coding-repository";
import type { InvoiceId } from "./ocr-provider";
import { emit } from "../registry/contract";

/** One line of the year-end lists of invoices that did not go through a business account. */
export interface InvoiceCreditorItem {
  id: InvoiceId;
  supplier: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  total: string | null;
  currency: string | null;
  /** A credit note is money the supplier owes the business. */
  kind: InvoiceKind;
}

export function resolveInvoiceDependencies(input: InvoiceDependencies): InvoiceTransactionDependencies {
  const invoices = input.invoices ?? resolveDefaultInvoiceRepository();
  return {
    tenancyRepository: input.tenancyRepository ?? defaultOnboardingRepository,
    documentRepository: input.documentRepository ?? resolveDefaultDocumentRepository(),
    invoices,
    transaction: input.transaction,
    codings: input.codings ?? resolveInvoiceCodingRepository(invoices),
    headings: input.headings ?? resolveDefaultHeadingRepository(),
    money: input.money ?? resolveDefaultMoneyRepository(),
    ledger: input.ledger ?? resolveDefaultLedgerStore(),
    bank: input.bank,
  };
}

export async function requireBusinessCapability(tenancy: OnboardingRepository, businessId: BusinessId, actorId: UserId, capability: "read_finance" | "edit_finance"): Promise<void> {
  let membership;
  try {
    membership = await requireOperationalMembership(tenancy, actorId, businessId);
  } catch {
    throw new InvoiceError(INVOICE_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  }
  if (membership?.status !== "active" || !membership.isActive) throw new InvoiceError(INVOICE_ERROR_CODES.BUSINESS_ACCESS_DENIED);
  try {
    requireCapability(membership, capability);
  } catch {
    throw new InvoiceError(INVOICE_ERROR_CODES.INSUFFICIENT_CAPABILITY);
  }
}

/** Runs `change` on an approved, not voided invoice the actor may edit, in one money, invoice and tenancy transaction. */
async function changeApproved(
  invoiceId: InvoiceId,
  actor: OnboardingActor,
  input: InvoiceDependencies,
  change: (current: Invoice, resolved: InvoiceTransactionDependencies, transactionTenancy: OnboardingRepository, actorId: UserId) => Promise<Invoice>,
  options: { allowVoided?: boolean; emits?: "invoice_payment_changed" | "invoice_voided"; /** The bank's movement that `change` matched with it. */ matched?: () => string | null } = {},
): Promise<Invoice> {
  const resolved = resolveInvoiceDependencies(input);
  const actorId = await resolveOnboardingActor(resolved.tenancyRepository, actor);
  const current = await getInvoice(invoiceId, actorId, input);
  await requireBusinessCapability(resolved.tenancyRepository, current.businessId, actorId, "edit_finance");
  if (current.reviewState !== "approved") throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_STATE);
  if (current.voidedAt && !options.allowVoided) throw new InvoiceError(INVOICE_ERROR_CODES.INVOICE_VOIDED);
  if (current.voidedAt) return current;
  // `change` saves with updateIfUnchanged, so a concurrent change since this read is a conflict.
  // The PostgreSQL tenancy transaction rewrites errors it does not know, so a refused period is kept aside and rethrown as it was.
  let refusal: LedgerError | undefined;
  const inTransaction = async (transactionTenancy: OnboardingRepository) => {
    try {
      return await change(current, resolved, transactionTenancy, actorId);
    } catch (error) {
      if (error instanceof LedgerError) refusal = error;
      throw error;
    }
  };
  // Money first, then invoice and tenancy: the lock order of the money service.
  let saved: Invoice;
  try {
    const bank = await bankFor(resolved.money, resolved.bank);
    saved = await resolved.money.transaction(async () => {
      // One at a time with the approvals: no movement pays two invoices.
      await resolved.money.lockYears(current.businessId);
      return bank.transaction(() => {
        if (resolved.transaction) return resolved.transaction(inTransaction);
        return resolved.invoices.transaction(() => resolved.tenancyRepository.transaction(inTransaction));
      });
    });
  } catch (error) {
    throw refusal ?? error;
  }
  // After the save, outside every transaction: handlers may read the repositories again.
  if (options.emits) await emit({ kind: options.emits, businessId: saved.businessId, invoiceId: saved.id }, actorId, { tenancy: resolved.tenancyRepository });
  const matched = options.matched?.();
  if (matched) await emit({ kind: "movement_allocated", businessId: saved.businessId, movementId: matched }, actorId, { tenancy: resolved.tenancyRepository });
  return saved;
}

/**
 * Changes how an approved invoice was paid: its movements are replaced (paid) or removed (not paid,
 * paid privately) atomically, or matched with the payment already in the books. Movements of a closed year are never touched.
 */
export async function changeInvoicePayment(invoiceId: InvoiceId, actor: OnboardingActor, payment: unknown, input: InvoiceDependencies = {}): Promise<Invoice> {
  const answer = normalizePayment(payment);
  let matched: string | null = null;
  return changeApproved(invoiceId, actor, input, async (current, resolved, transactionTenancy, actorId) => {
    // Movements first: their typed refusal (wrong account, closed year…) wins over the invoice's own keys.
    const written = await payInvoice(resolved, transactionTenancy, actorId, current, answer, { ask: true });
    matched = written.matched;
    const saved = await resolved.invoices.updateIfUnchanged({ ...current, ...paymentFields(written.payment), updatedAt: new Date().toISOString() }, "approved", current.updatedAt);
    await transactionTenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: "invoice_payment_changed", entityId: saved.id, metadata: paymentAudit(written.payment) });
    return saved;
  }, { emits: "invoice_payment_changed", matched: () => matched });
}

/** Voids an approved invoice for good and removes its movements. Voiding twice changes nothing. */
export async function voidInvoice(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<Invoice> {
  return changeApproved(invoiceId, actor, input, async (current, resolved, transactionTenancy, actorId) => {
    const at = new Date().toISOString();
    await writeInvoiceMovements(resolved, transactionTenancy, actorId, current, { status: "unpaid" });
    const saved = await resolved.invoices.updateIfUnchanged({ ...current, voidedAt: at, updatedAt: at }, "approved", current.updatedAt);
    await transactionTenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: "invoice_voided", entityId: saved.id });
    return saved;
  }, { allowVoided: true, emits: "invoice_voided" });
}

/**
 * The owner throws away a paper that was read but not approved: it leaves everything that waits for them, its document stays
 * kept, and nothing had reached the books. An approved invoice is voided instead (voidInvoice). Twice changes nothing.
 */
export function discardInvoice(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<Invoice> {
  return setDiscarded(invoiceId, actor, input, true);
}

/** LH-082: brings back to review an invoice discarded before it was approved: its paper has one invoice for good, so it is not read again. */
export function restoreInvoice(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<Invoice> {
  return setDiscarded(invoiceId, actor, input, false);
}

async function setDiscarded(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies, discarded: boolean): Promise<Invoice> {
  const resolved = resolveInvoiceDependencies(input);
  const actorId = await resolveOnboardingActor(resolved.tenancyRepository, actor);
  const current = await getInvoice(invoiceId, actorId, input);
  await requireBusinessCapability(resolved.tenancyRepository, current.businessId, actorId, "edit_finance");
  if (current.reviewState === "approved") throw new InvoiceError(INVOICE_ERROR_CODES.INVALID_STATE);
  if (Boolean(current.voidedAt) === discarded) return current;
  const inTransaction = async (transactionTenancy: OnboardingRepository) => {
    const at = new Date().toISOString();
    const saved = await resolved.invoices.updateIfUnchanged({ ...current, voidedAt: discarded ? at : null, updatedAt: at }, current.reviewState, current.updatedAt);
    await transactionTenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: discarded ? "invoice_discarded" : "invoice_restored", entityId: saved.id });
    return saved;
  };
  if (resolved.transaction) return resolved.transaction(inTransaction);
  return resolved.invoices.transaction(() => resolved.tenancyRepository.transaction(inTransaction));
}

async function listByPaymentStatus(businessId: BusinessId, status: PaymentStatus, actor: OnboardingActor, input: InvoiceDependencies): Promise<InvoiceCreditorItem[]> {
  const resolved = resolveInvoiceDependencies(input);
  const actorId = await resolveOnboardingActor(resolved.tenancyRepository, actor);
  await requireBusinessCapability(resolved.tenancyRepository, businessId, actorId, "read_finance");
  return (await resolved.invoices.listByBusinessId(businessId))
    .filter((invoice) => invoice.reviewState === "approved" && !invoice.voidedAt && invoice.paymentStatus === status)
    .sort((left, right) => (left.invoiceDate ?? "").localeCompare(right.invoiceDate ?? "") || left.id.localeCompare(right.id))
    .map((invoice) => ({ id: invoice.id, supplier: invoice.supplier, invoiceNumber: invoice.invoiceNumber, invoiceDate: invoice.invoiceDate, total: invoice.total, currency: invoice.currencyReference, kind: invoice.kind ?? "invoice" }));
}

/** Approved invoices not paid yet: the year-end creditors. */
export async function listUnpaidInvoices(businessId: BusinessId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<InvoiceCreditorItem[]> {
  return listByPaymentStatus(businessId, "unpaid", actor, input);
}

/** Approved invoices the owner paid with private money or cash outside the app: capital introduced. */
export async function listPrivatelyPaidInvoices(businessId: BusinessId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<InvoiceCreditorItem[]> {
  return listByPaymentStatus(businessId, "paid_privately", actor, input);
}
