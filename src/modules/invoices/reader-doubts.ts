import { normalizeContactName, type Contact } from "../purchases/repository";
import type { MoneyRepository } from "../accounting/money-repository";
import { paymentAlreadyFiled } from "../bank/open-item-doubt";
import type { Invoice, InvoiceRepository } from "./invoice-service";

// LH-082 (AUT-4): the doubts about an invoice that keep the reader from entering it by itself (invoice-reading.ts), and that
// the review tells the owner (invoice-review-service.ts). One rule for both, so what waits always says why.

const sameText = (left: string | null | undefined, right: string | null | undefined) => {
  const [a, b] = [left, right].map((value) => (value ?? "").replace(/\s+/g, "").toUpperCase());
  return a !== "" && a === b;
};

/**
 * Another invoice of the business that may be this same one: the same supplier with the same number, or with the same
 * total on the same day.
 */
export async function possibleDuplicate(invoice: Invoice, invoices: Pick<InvoiceRepository, "listByBusinessId">): Promise<boolean> {
  const supplier = normalizeContactName(invoice.supplier ?? "");
  return (await invoices.listByBusinessId(invoice.businessId)).some((other) => {
    if (other.id === invoice.id || other.voidedAt) return false;
    const sameSupplier = (invoice.contactId && other.contactId === invoice.contactId) || (supplier !== "" && normalizeContactName(other.supplier ?? "") === supplier);
    if (!sameSupplier) return false;
    return sameText(other.invoiceNumber, invoice.invoiceNumber) || (sameText(other.total, invoice.total) && sameText(other.invoiceDate, invoice.invoiceDate));
  });
}

/** Whether a bank movement already filed under a category may be this invoice's payment: entered too, its cost counts twice. */
export function paymentMayBeFiled(invoice: Invoice, money: MoneyRepository): Promise<boolean> {
  return paymentAlreadyFiled(invoice.businessId, { date: invoice.invoiceDate, total: invoice.total, kind: invoice.kind }, money);
}

/** Whether the business already knows how to file this supplier: both answers a first approval teaches. */
export function supplierKnown(contact: Contact | null): boolean {
  return Boolean(contact?.defaultHeadingId && contact.defaultGstTreatment);
}
