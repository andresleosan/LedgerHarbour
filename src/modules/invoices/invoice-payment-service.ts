import { defaultOnboardingRepository, resolveOnboardingActor, type OnboardingActor, type OnboardingRepository } from "../tenancy/business-service";
import { requireOperationalMembership } from "../tenancy/business-lifecycle-service";
import { requireCapability } from "../permissions/authorize";
import type { BusinessId, UserId } from "../tenancy/types";
import { parsePounds } from "../accounting/money";
import { answersBankLine, resolveDefaultMoneyRepository, type MoneyRepository } from "../accounting/money-repository";
import { resolveDefaultHeadingRepository } from "../accounting/heading-service";
import { bankFor } from "../bank/payment-lines";
import type { BankRepository } from "../bank/repository";
import {
  asInvoiceError,
  getInvoice,
  INVOICE_ERROR_CODES,
  InvoiceError,
  normalizePayment,
  paymentAudit,
  paymentFields,
  requireDateOpen,
  resolveDefaultDocumentRepository,
  resolveDefaultInvoiceRepository,
  payInvoice,
  writeInvoiceMovements,
  type Invoice,
  type InvoiceDependencies,
  type InvoiceKind,
  type InvoicePayment,
  type InvoiceTransactionDependencies,
  type PaymentStatus,
} from "./invoice-service";
import { categoryTakenOff, createAllocationReader, releaseItemAllocations } from "../bank/allocations";
import { LedgerError } from "../ledger/contract";
import { resolveDefaultLedgerStore } from "../ledger/memory-ledger-store";
import { resolveInvoiceCodingRepository } from "./invoice-coding-repository";
import type { InvoiceId } from "./ocr-provider";
import { PURCHASE_SOURCE } from "../purchases/open-items";
import { emit, type Allocation } from "../registry/contract";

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

const partsOf = async (invoice: Pick<Invoice, "businessId" | "id">, input: InvoiceDependencies): Promise<Allocation[]> =>
  createAllocationReader(await bankFor(input.money, input.bank), input.money ?? resolveDefaultMoneyRepository()).forItem(invoice.businessId, PURCHASE_SOURCE, invoice.id);
const penceIn = (parts: readonly Allocation[]): number => parts.reduce((sum, part) => sum + Math.abs(part.amountPence), 0);

/** What the invoice's own payment took of a line of the bank that it answered, in pence: it is that line, whoever wrote it down first, and all of it. */
async function answeredPence(invoice: Pick<Invoice, "businessId" | "id">, money: MoneyRepository): Promise<number> {
  const written = await money.listInvoiceMovements(invoice.businessId, invoice.id);
  return !written.some(answersBankLine) ? 0 : Math.abs(written.reduce((sum, movement) => sum + parsePounds(movement.amount), 0));
}

/** What bank lines matched to the invoice paid of it, in pence. */
export async function paidByBankLines(invoice: Pick<Invoice, "businessId" | "id">, input: InvoiceDependencies): Promise<number> {
  return penceIn(await partsOf(invoice, input));
}

/** The same for the screen, with how much of it are payments somebody typed: taken off, those stay in Movements and count again (sendLinesBack). */
export async function bankPaymentsOf(invoice: Pick<Invoice, "businessId" | "id">, input: InvoiceDependencies): Promise<{ bankLinesPence: number; typedPence: number; bankLines: number }> {
  const money = input.money ?? resolveDefaultMoneyRepository();
  const parts = await partsOf(invoice, input);
  const typed: Allocation[] = [];
  for (const part of parts) if ((await money.findMovement(part.movementId, invoice.businessId))?.origin === "manual") typed.push(part);
  const answeredHere = await answeredPence(invoice, money);
  return { bankLinesPence: penceIn(parts) + answeredHere, typedPence: penceIn(typed), bankLines: parts.length + (answeredHere > 0 ? 1 : 0) };
}

/** The bank's line that paid all of it, or the several that did, as `leftLine` keeps them: its next approval asks about them once they are let go (linesBefore in invoice-service.ts). */
export async function linesPayingAll(invoice: Pick<Invoice, "businessId" | "paymentStatus">, parts: ReadonlyArray<Pick<Allocation, "movementId" | "amountPence">>, money: MoneyRepository): Promise<string | undefined> {
  if (invoice.paymentStatus !== "paid") return undefined;
  for (const part of parts) {
    const line = await money.findMovement(part.movementId, invoice.businessId);
    if (!line || parsePounds(line.amount) !== part.amountPence) return undefined;
  }
  return parts.map((part) => part.movementId).join(" ") || undefined;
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
  /** `moved`: the bank lines `change` matched with the invoice or took it off, announced after the save. */
  options: { allowVoided?: boolean; emits?: "invoice_payment_changed" | "invoice_voided"; moved?: ReadonlySet<string> } = {},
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
      return bank.settling(current.businessId, () => {
        if (resolved.transaction) return resolved.transaction(inTransaction);
        return resolved.invoices.transaction(() => resolved.tenancyRepository.transaction(inTransaction));
      });
    });
  } catch (error) {
    throw refusal ?? error;
  }
  // After the save, outside every transaction: handlers may read the repositories again.
  if (options.emits) await emit({ kind: options.emits, businessId: saved.businessId, invoiceId: saved.id }, actorId, { tenancy: resolved.tenancyRepository });
  for (const movementId of options.moved ?? []) await emit({ kind: "movement_allocated", businessId: saved.businessId, movementId }, actorId, { tenancy: resolved.tenancyRepository });
  return saved;
}

/** What is entered on the invoice's own date stays while its year is closed. In one whose books are locked it does by itself: the change is entered today. */
async function requireInvoiceYearOpen(resolved: InvoiceTransactionDependencies, { businessId, invoiceDate: date }: Invoice): Promise<void> {
  if (date === null || await resolved.ledger.isLocked(businessId, date)) return;
  if ((await resolved.money.listYears(businessId)).some((year) => year.status === "closed" && year.startDate <= date && date <= year.endDate)) throw new InvoiceError(INVOICE_ERROR_CODES.FINANCIAL_YEAR_CLOSED);
}

/**
 * Takes the bank lines off the invoice, all of them back to review: in the category one may have had, nobody would look at it again.
 * A payment somebody `typed` cannot wait there: it keeps its category, where it counts again.
 */
async function sendLinesBack(invoice: Invoice, resolved: InvoiceTransactionDependencies, bank: BankRepository, transactionTenancy: OnboardingRepository, actorId: UserId): Promise<{ lines: string[]; typed: string[] }> {
  const lines = await asInvoiceError(() => releaseItemAllocations(invoice.businessId, PURCHASE_SOURCE, invoice.id, { bank, money: resolved.money, ledger: resolved.ledger }));
  const typed: string[] = [];
  for (const movementId of lines) {
    const line = await resolved.money.findMovement(movementId, invoice.businessId);
    if (line?.origin === "manual") typed.push(line.id);
    else if (line?.headingId) {
      await resolved.money.updateMovement({ ...line, headingId: null, codedByRuleId: null, updatedAt: new Date().toISOString() }, invoice.businessId);
      await transactionTenancy.appendAuditEvent({ businessId: invoice.businessId, actorId, ...categoryTakenOff(line) });
    }
  }
  return { lines, typed };
}

/**
 * Whether it is the payment the invoice already wrote, saved again: the same account and pounds, on the same day or, once a bank
 * line answered it, on any. No other line is looked for then: it would be somebody else's.
 */
async function isItsOwnPayment(invoice: Invoice, answer: InvoicePayment, money: MoneyRepository): Promise<boolean> {
  if (answer.status !== "paid" || answer.bankLine !== undefined || invoice.paymentStatus !== "paid" || invoice.paidAccountId !== answer.accountId || invoice.amountDebited !== answer.amountDebited) return false;
  const written = await money.listInvoiceMovements(invoice.businessId, invoice.id);
  return written.length > 0 && (invoice.paidOn === answer.paidOn || written.some((movement) => movement.sourceRef !== null));
}

/**
 * Changes how an approved invoice was paid: its movements are replaced (paid) or removed (not paid,
 * paid privately) atomically, or matched with the payment already in the books. Movements of a closed year are never touched.
 * One that a bank line paid, all or in part, or whose payment answered one, was paid that way: any other payment would count twice. Saying it is not paid
 * takes the line off it, back to review; a payment somebody typed would count beside the invoice, so it is asked about first.
 */
export async function changeInvoicePayment(invoiceId: InvoiceId, actor: OnboardingActor, payment: unknown, input: InvoiceDependencies = {}): Promise<Invoice> {
  const answer = normalizePayment(payment);
  const moved = new Set<string>();
  return changeApproved(invoiceId, actor, input, async (current, resolved, transactionTenancy, actorId) => {
    const bank = await bankFor(resolved.money, resolved.bank);
    const own = await isItsOwnPayment(current, answer, resolved.money);
    let typed: string[] = [];
    if (answer.status === "paid_privately" || current.paymentStatus === "paid_privately") await requireInvoiceYearOpen(resolved, current);
    if (answer.status === "unpaid") {
      const back = await sendLinesBack(current, resolved, bank, transactionTenancy, actorId);
      for (const movementId of back.lines) moved.add(movementId);
      typed = back.typed;
    } else if (await paidByBankLines(current, { money: resolved.money, bank }) > 0 || (!own && await answeredPence(current, resolved.money) > 0)) throw new InvoiceError(INVOICE_ERROR_CODES.PAID_BY_BANK_LINE);
    // The owner's own payment is entered on the invoice's date; one from an account, on the day it was paid.
    if (answer.status === "paid_privately") await requireDateOpen(resolved.ledger, current);
    const payment = own ? { ...answer, bankLine: "none" } : answer;
    // Movements first: their typed refusal (wrong account, closed year…) wins over the invoice's own keys.
    const written = await payInvoice(resolved, transactionTenancy, actorId, typed.length > 0 ? { ...current, leftLine: typed.join(" ") } : current, payment, { ask: moved.size === 0 || typed.length > 0 });
    for (const movementId of [...written.restored, ...written.matched]) moved.add(movementId);
    const saved = await resolved.invoices.updateIfUnchanged({ ...current, ...paymentFields(written.payment), updatedAt: new Date().toISOString() }, "approved", current.updatedAt);
    await transactionTenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: "invoice_payment_changed", entityId: saved.id, metadata: paymentAudit(written.payment) });
    return saved;
  }, { emits: "invoice_payment_changed", moved });
}

/** Voids an approved invoice for good and removes its movements; a bank line that paid it goes back to review. Voiding twice changes nothing. */
export async function voidInvoice(invoiceId: InvoiceId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<Invoice> {
  const moved = new Set<string>();
  return changeApproved(invoiceId, actor, input, async (current, resolved, transactionTenancy, actorId) => {
    const bank = await bankFor(resolved.money, resolved.bank);
    const at = new Date().toISOString();
    await requireInvoiceYearOpen(resolved, current);
    const paidIt = await linesPayingAll(current, await createAllocationReader(bank, resolved.money).forItem(current.businessId, PURCHASE_SOURCE, current.id), resolved.money);
    const restored = await writeInvoiceMovements(resolved, transactionTenancy, actorId, current, { status: "unpaid" });
    const leftLine = paidIt ?? restored[0];
    for (const movementId of restored) moved.add(movementId);
    for (const movementId of (await sendLinesBack(current, resolved, bank, transactionTenancy, actorId)).lines) moved.add(movementId);
    // Reviewed again, it is proposed as it was paid. With no single line to go by, that would be a payment beside the bank's own: it is not paid.
    const how = { ...(leftLine ? { leftLine } : {}), ...(moved.size > (leftLine ? 1 : 0) ? paymentFields({ status: "unpaid" }) : {}) };
    const saved = await resolved.invoices.updateIfUnchanged({ ...current, ...how, voidedAt: at, updatedAt: at }, "approved", current.updatedAt);
    await transactionTenancy.appendAuditEvent({ businessId: saved.businessId, actorId, type: "invoice_voided", entityId: saved.id });
    return saved;
  }, { allowVoided: true, emits: "invoice_voided", moved });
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

/** Approved invoices paid from a business account, by a bank line or when they were approved. */
export async function listPaidInvoices(businessId: BusinessId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<InvoiceCreditorItem[]> {
  return listByPaymentStatus(businessId, "paid", actor, input);
}

/** Approved invoices the owner paid with private money or cash outside the app: capital introduced. */
export async function listPrivatelyPaidInvoices(businessId: BusinessId, actor: OnboardingActor, input: InvoiceDependencies = {}): Promise<InvoiceCreditorItem[]> {
  return listByPaymentStatus(businessId, "paid_privately", actor, input);
}
