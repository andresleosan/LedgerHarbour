import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { requireOperationalMembership } from "../tenancy/business-lifecycle-service";
import { requireCapability } from "../permissions/authorize";
import type { BusinessId, UserId } from "../tenancy/types";
import { resolveDefaultMoneyRepository } from "../accounting/money-repository";
import { resolveDefaultHeadingRepository } from "../accounting/heading-service";
import {
  getInvoice,
  INVOICE_ERROR_CODES,
  InvoiceError,
  normalizePayment,
  paymentAudit,
  paymentFields,
  requireDateOpen,
  resolveDefaultDocumentRepository,
  resolveDefaultInvoiceRepository,
  writeInvoiceMovements,
  type Invoice,
  type InvoiceDependencies,
  type InvoiceKind,
  type InvoiceTransactionDependencies,
  type PaymentStatus,
} from "./invoice-service";
import { createAllocationReader, releaseItemAllocations } from "../bank/allocations";
import { resolveDefaultBankRepository, type BankRepository } from "../bank/repository";
import { LedgerError } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import { resolveInvoiceCodingRepository } from "./invoice-coding-repository";
import type { InvoiceId } from "./ocr-provider";
import { PURCHASE_SOURCE } from "../purchases/open-items";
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

function resolve(input: InvoiceDependencies): InvoiceTransactionDependencies {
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
  };
}

/** Where the bank lines matched to these invoices are: the store given, else the runtime's when the invoices are the runtime's. */
export async function bankOf(input: InvoiceDependencies): Promise<BankRepository> {
  if (input.bank) return input.bank;
  const context = (await import("../persistence/repository-factory")).getPersistenceContext();
  return !input.invoices || input.invoices === context.invoiceRepository ? context.bankRepository : resolveDefaultBankRepository();
}

/** What bank lines matched to the invoice paid of it, in pence. */
export async function paidByBankLines(invoice: Pick<Invoice, "businessId" | "id">, input: InvoiceDependencies): Promise<number> {
  const rows = await createAllocationReader(await bankOf(input), input.money ?? resolveDefaultMoneyRepository()).forItem(invoice.businessId, PURCHASE_SOURCE, invoice.id);
  return rows.reduce((sum, row) => sum + Math.abs(row.amountPence), 0);
}

async function requireBusinessCapability(tenancy: OnboardingRepository, businessId: BusinessId, actorId: UserId, capability: "read_finance" | "edit_finance"): Promise<void> {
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
  /** `freed`: the bank lines `change` took the invoice off, announced after the save. */
  options: { allowVoided?: boolean; emits?: "invoice_payment_changed" | "invoice_voided"; freed?: readonly string[] } = {},
): Promise<Invoice> {
  const resolved = resolve(input);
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
    saved = await resolved.money.transaction(() => {
      if (resolved.transaction) return resolved.transaction(inTransaction);
      return resolved.invoices.transaction(() => resolved.tenancyRepository.transaction(inTransaction));
    });
  } catch (error) {
    throw refusal ?? error;
  }
  // After the save, outside every transaction: handlers may read the repositories again.
  if (options.emits) await emit({ kind: options.emits, businessId: saved.businessId, invoiceId: saved.id }, actorId, { tenancy: resolved.tenancyRepository });
  for (const movementId of options.freed ?? []) await emit({ kind: "movement_allocated", businessId: saved.businessId, movementId }, actorId, { tenancy: resolved.tenancyRepository });
  return saved;
}

/**
 * Changes how an approved invoice was paid: its movements are replaced (paid) or removed (not paid,
 * paid privately) atomically. Movements of a closed year are never touched. One that a bank line paid, all or in part, was
 * paid that way: any other payment would count twice. Saying it is not paid takes the line off it, back to review.
 */
export async function changeInvoicePayment(invoiceId: InvoiceId, actor: OnboardingActor, payment: unknown, input: InvoiceDependencies = {}): Promise<Invoice> {
  const answer = normalizePayment(payment);
  const bank = await bankOf(input);
  const freed: string[] = [];
  return changeApproved(invoiceId, actor, input, (current, resolved, transactionTenancy, actorId) => bank.settling(current.businessId, async () => {
    if (answer.status === "unpaid") freed.push(...await releaseItemAllocations(current.businessId, PURCHASE_SOURCE, current.id, { bank, money: resolved.money, ledger: resolved.ledger }));
    else if (await paidByBankLines(current, { ...input, bank, money: resolved.money }) > 0) throw new InvoiceError(INVOICE_ERROR_CODES.PAID_BY_BANK_LINE);
    // The owner's own payment is entered on the invoice's date; one from an account, on the day it was paid.
    if (answer.status === "paid_privately") await requireDateOpen(resolved.ledger, current);
    // Movements first: their typed refusal (wrong account, closed year…) wins over the invoice's own keys.
    await writeInvoiceMovements(resolved, transactionTenancy, actorId, current, answer);
    const saved = await resolved.invoices.updateIfUnchanged({ ...current, ...paymentFields(answer), updatedAt: new Date().toISOString() }, "approved", current.updatedAt);
    await transactionTenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: "invoice_payment_changed", entityId: saved.id, metadata: paymentAudit(answer) });
    return saved;
  }), { emits: "invoice_payment_changed", freed });
}

/** Voids an approved invoice for good and removes its movements; a bank line that paid it goes back to review. Voiding twice changes nothing. */
export async function voidInvoice(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<Invoice> {
  const bank = await bankOf(input);
  const freed: string[] = [];
  return changeApproved(invoiceId, actor, input, (current, resolved, transactionTenancy, actorId) => bank.settling(current.businessId, async () => {
    const at = new Date().toISOString();
    await writeInvoiceMovements(resolved, transactionTenancy, actorId, current, { status: "unpaid" });
    freed.push(...await releaseItemAllocations(current.businessId, PURCHASE_SOURCE, current.id, { bank, money: resolved.money, ledger: resolved.ledger }));
    const saved = await resolved.invoices.updateIfUnchanged({ ...current, voidedAt: at, updatedAt: at }, "approved", current.updatedAt);
    await transactionTenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: "invoice_voided", entityId: saved.id });
    return saved;
  }), { allowVoided: true, emits: "invoice_voided", freed });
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
  const resolved = resolve(input);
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
  const resolved = resolve(input);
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

/** Approved invoices paid from a business account, by a bank line or when they were approved. */
export async function listPaidInvoices(businessId: BusinessId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<InvoiceCreditorItem[]> {
  return listByPaymentStatus(businessId, "paid", actor, input);
}

/** Approved invoices the owner paid with private money or cash outside the app: capital introduced. */
export async function listPrivatelyPaidInvoices(businessId: BusinessId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<InvoiceCreditorItem[]> {
  return listByPaymentStatus(businessId, "paid_privately", actor, input);
}
