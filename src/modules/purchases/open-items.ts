import { formatPence, parsePounds } from "../accounting/money";
import type { MoneyRepository } from "../accounting/money-repository";
import type { InvoiceRepository } from "../invoices/invoice-service";
import { debitedAbroad, isAbroad } from "../invoices/payment-shares";
import { CONTROL } from "../ledger/standard-chart";
import type { AllocationReader, CloseCheck, InboxItem, InboxSource, OpenItem, OpenItemSource } from "../registry/contract";
import type { OnboardingRepository } from "../tenancy/business-service";
import type { BusinessId } from "../tenancy/types";
import { PurchasesError, survivingContact, type PurchasesRepository } from "./repository";

export const PURCHASE_SOURCE = "purchase_invoice";

export interface PurchaseOpenItemDependencies {
  invoices: InvoiceRepository;
  allocations: AllocationReader;
  money: MoneyRepository;
  /** When given, an invoice's contact is reported as the one it was merged into. */
  purchases?: PurchasesRepository;
}

function totalPence(total: string | null): number {
  try {
    return total === null ? 0 : parsePounds(total);
  } catch {
    return 0;
  }
}

/**
 * Approved supplier invoices still waiting for money. A supplier invoice expects money out (negative
 * outstanding), a credit note money in. `asOf` counts only allocations dated on or before it and leaves out
 * invoices dated after it, and keeps an invoice that was paid after it, so a year end sees an invoice paid in two parts, one after the year, as part owed.
 */
export interface PurchaseOpenItemSource extends OpenItemSource {
  list(businessId: BusinessId, asOf?: string): Promise<OpenItem[]>;
}

export function createPurchaseOpenItemSource(resolve: () => Promise<PurchaseOpenItemDependencies> | PurchaseOpenItemDependencies): PurchaseOpenItemSource {
  return {
    source: PURCHASE_SOURCE,

    async list(businessId: BusinessId, asOf?: string) {
      const { invoices, allocations, purchases } = await resolve();
      const items: OpenItem[] = [];
      for (const invoice of await invoices.listByBusinessId(businessId)) {
        if (invoice.reviewState !== "approved" || invoice.voidedAt) continue;
        const date = invoice.invoiceDate ?? invoice.createdAt.slice(0, 10);
        if (asOf !== undefined && date > asOf) continue;
        // At a past date an invoice paid since then was still owed on it.
        const owedThen = invoice.paymentStatus === "unpaid" || (asOf !== undefined && invoice.paymentStatus === "paid" && (invoice.paidOn ?? "") > asOf);
        if (!owedThen) continue;
        // An allocation carries the sign of its bank line, and a payment is money out.
        const allocated = (await allocations.forItem(businessId, PURCHASE_SOURCE, invoice.id))
          .filter((allocation) => asOf === undefined || allocation.date <= asOf)
          .reduce((sum, allocation) => sum + Math.abs(allocation.amountPence), 0);
        const outstanding = Math.max((debitedAbroad(invoice) ?? totalPence(invoice.total)) - allocated, 0);
        if (outstanding === 0) continue;
        items.push({
          source: PURCHASE_SOURCE,
          id: invoice.id,
          account: CONTROL.tradeCreditors,
          contactName: invoice.supplier,
          contactId: invoice.contactId && purchases ? ((await survivingContact(purchases, businessId, invoice.contactId))?.id ?? invoice.contactId) : (invoice.contactId ?? null),
          date,
          reference: invoice.invoiceNumber,
          outstandingPence: (invoice.kind ?? "invoice") === "credit_note" ? outstanding : -outstanding,
          ...(isAbroad(invoice) ? { abroad: true } : {}),
        });
      }
      return items.sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id));
    },

    listAt(businessId, date) {
      return this.list(businessId, date);
    },

    /**
     * `allocatedPence` is the cumulative total allocated to the invoice after the change, so a repeat
     * of the same call changes nothing. The bank line already exists: this never writes a movement.
     */
    async settled(businessId, itemId, allocatedPence, date) {
      const { invoices, allocations, money } = await resolve();
      const invoice = await invoices.findById(itemId as never);
      if (!invoice || invoice.businessId !== businessId || invoice.reviewState !== "approved" || invoice.voidedAt) return;
      const total = totalPence(invoice.total);
      if (allocatedPence >= total && total > 0) {
        const last = (await allocations.forItem(businessId, PURCHASE_SOURCE, itemId))
          .sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id)).at(-1);
        const movement = last ? await money.findMovement(last.movementId, businessId) : null;
        if (!movement) throw new PurchasesError("NO_ALLOCATION");
        if (invoice.paymentStatus === "paid" && invoice.paidAccountId === movement.moneyAccountId && invoice.paidOn === date) return;
        // A payment recorded with the invoice has its own movements; the allocation does not replace them.
        if (invoice.paymentStatus === "paid" && (await money.listInvoiceMovements(businessId, invoice.id)).length > 0) return;
        await invoices.updateIfUnchanged({ ...invoice, paymentStatus: "paid", paidAccountId: movement.moneyAccountId, paidOn: date, amountDebited: formatPence(total), updatedAt: new Date().toISOString() }, "approved", invoice.updatedAt);
        return;
      }
      // Fewer allocations than before: a payment that only the allocations made goes back to unpaid.
      if (invoice.paymentStatus === "paid" && (await money.listInvoiceMovements(businessId, invoice.id)).length === 0) {
        await invoices.updateIfUnchanged({ ...invoice, paymentStatus: "unpaid", paidAccountId: null, paidOn: null, amountDebited: null, updatedAt: new Date().toISOString() }, "approved", invoice.updatedAt);
      }
    },
  };
}

/** Documents waiting for the owner: read but not yet approved, most urgent (due soonest) first. */
export function createPurchaseInboxSource(resolve: () => Promise<{ invoices: InvoiceRepository }> | { invoices: InvoiceRepository }): InboxSource {
  return {
    async list(businessId) {
      const { invoices } = await resolve();
      const items: InboxItem[] = [];
      for (const invoice of await invoices.listByBusinessId(businessId)) {
        if (invoice.reviewState === "approved" || invoice.voidedAt) continue;
        const name = invoice.supplier?.trim() || "a supplier";
        items.push({
          id: `purchase_confirm:${invoice.id}`,
          kind: "purchase_document_to_confirm",
          title: `Check the invoice from ${name}`,
          why: invoice.reviewState === "needs_review" ? "Part of it could not be read with confidence." : "It was read and needs your category and approval.",
          ifSkipped: "It is left out of your books and of any GST you could claim.",
          es: {
            title: `Revisar la factura de ${invoice.supplier?.trim() || "un proveedor"}`,
            why: invoice.reviewState === "needs_review" ? "Una parte no se pudo leer con seguridad." : "Está leída y espera tu categoría y tu visto bueno.",
            ifSkipped: "Se queda fuera de tus libros y del GST que podrías recuperar.",
          },
          href: `/business/${businessId}/invoices/${invoice.id}`,
          urgency: invoice.reviewState === "needs_review" ? 2 : 3,
          dueDate: invoice.dueDate,
        });
      }
      return items.sort((left, right) => (left.dueDate ?? "9999").localeCompare(right.dueDate ?? "9999") || left.id.localeCompare(right.id));
    },
  };
}

const CONFIRMED_ACTION = "unpaid_suppliers_confirmed";

/** The owner confirms that the unpaid supplier invoices up to the end of the range are the full list. */
export async function confirmUnpaidSuppliers(tenancy: OnboardingRepository, businessId: BusinessId, range: { from: string; to: string }, actorId: Parameters<OnboardingRepository["appendAuditEvent"]>[0]["actorId"]): Promise<void> {
  const entityId = `${range.from}..${range.to}`;
  // Confirming again changes nothing: one event per range.
  if ((await tenancy.listAuditEvents(businessId)).some((event) => event.type === CONFIRMED_ACTION && event.entityId === entityId)) return;
  await tenancy.appendAuditEvent({ businessId, actorId, type: CONFIRMED_ACTION, entityId, metadata: range });
}

/** Done when no approved invoice is unpaid at the end of the range, or when the owner confirmed the list for this range. */
export function createUnpaidSuppliersCheck(resolve: () => Promise<{ invoices: InvoiceRepository; tenancy: OnboardingRepository }> | { invoices: InvoiceRepository; tenancy: OnboardingRepository }): CloseCheck {
  return {
    key: "unpaid_suppliers_confirmed",
    async run(businessId, range) {
      const { invoices, tenancy } = await resolve();
      const unpaid = (await invoices.listByBusinessId(businessId)).filter((invoice) =>
        invoice.reviewState === "approved" && !invoice.voidedAt && invoice.paymentStatus === "unpaid" && (invoice.invoiceDate ?? invoice.createdAt.slice(0, 10)) <= range.to);
      if (unpaid.length === 0) return { status: "done", detail: "No supplier invoices are waiting to be paid.", es: "No hay facturas de proveedores por pagar." };
      const confirmed = (await tenancy.listAuditEvents(businessId)).some((event) => event.type === CONFIRMED_ACTION && event.entityId === `${range.from}..${range.to}`);
      return confirmed
        ? { status: "done", detail: `${unpaid.length} unpaid supplier invoice(s) confirmed by the owner.`, es: `Facturas de proveedores por pagar, confirmadas por el dueño: ${unpaid.length}.` }
        : { status: "open", detail: `${unpaid.length} supplier invoice(s) are unpaid. Confirm the list is complete.`, es: `Facturas de proveedores por pagar: ${unpaid.length}. Confirma que la lista está completa.` };
    },
  };
}
