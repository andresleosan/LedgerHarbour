import { parsePounds } from "../accounting/money";
import { normalizeContactName, type Contact } from "../purchases/repository";
import { AUTO_CLASSIFY_MAX_PENCE } from "../worker/auto-proposal";
import type { MoneyRepository } from "../accounting/money-repository";
import { paymentAlreadyFiled } from "../bank/open-item-doubt";
import type { BankRepository } from "../bank/repository";
import type { Invoice, InvoiceRepository } from "./invoice-service";

// LH-082 (AUT-4): the doubts about an invoice that keep the reader from entering it by itself (invoice-reading.ts), and that
// the review tells the owner (invoice-review-service.ts). One rule for both, so what waits always says why.

const sameText = (left: string | null | undefined, right: string | null | undefined) => {
  const [a, b] = [left, right].map((value) => (value ?? "").replace(/\s+/g, "").toUpperCase());
  return a !== "" && a === b;
};

/** The other invoices of the business from the same supplier, by contact or by name, voided ones left out. */
async function othersOfSupplier(invoice: Invoice, invoices: Pick<InvoiceRepository, "listByBusinessId">): Promise<Invoice[]> {
  const supplier = normalizeContactName(invoice.supplier ?? "");
  return (await invoices.listByBusinessId(invoice.businessId)).filter((other) => other.id !== invoice.id && !other.voidedAt
    && ((invoice.contactId && other.contactId === invoice.contactId) || (supplier !== "" && normalizeContactName(other.supplier ?? "") === supplier)));
}

/** How many times the biggest invoice a person approved from a supplier the next one may be before it is out of the usual. */
export const USUAL_TOTAL_TIMES = 3;

const totalOf = (invoice: Pick<Invoice, "total">): number => {
  try { return invoice.total ? parsePounds(invoice.total) : 0; } catch { return 0; }
};

/**
 * Whether the total is far from what this supplier bills: over £1,000 and over three times the biggest one a person
 * approved. A supplier is known by its name, and anybody can print a name on a paper.
 */
export async function unusualTotal(invoice: Invoice, invoices: Pick<InvoiceRepository, "listByBusinessId">): Promise<boolean> {
  const total = totalOf(invoice);
  if (total <= AUTO_CLASSIFY_MAX_PENCE) return false;
  const approved = (await othersOfSupplier(invoice, invoices)).filter((other) => other.reviewState === "approved" && other.approvedBy !== "reader" && other.kind !== "credit_note");
  return total > USUAL_TOTAL_TIMES * Math.max(0, ...approved.map(totalOf));
}

/**
 * The other invoices of the business that may be this same one: the same supplier with the same number, or with the same
 * total on the same day.
 */
async function sameInvoices(invoice: Invoice, invoices: Pick<InvoiceRepository, "listByBusinessId">): Promise<Invoice[]> {
  return (await othersOfSupplier(invoice, invoices)).filter((other) => {
    return sameText(other.invoiceNumber, invoice.invoiceNumber) || (sameText(other.total, invoice.total) && sameText(other.invoiceDate, invoice.invoiceDate));
  });
}

/** Whether there is another one: neither goes in by itself. */
export async function possibleDuplicate(invoice: Invoice, invoices: Pick<InvoiceRepository, "listByBusinessId">): Promise<boolean> {
  return (await sameInvoices(invoice, invoices)).length > 0;
}

/**
 * The one this invoice would repeat: already in the books, or here before it. Of two papers still waiting only the later
 * one is told, so the owner has one to approve and one to throw away.
 */
export async function repeatedInvoice(invoice: Invoice, invoices: Pick<InvoiceRepository, "listByBusinessId">): Promise<Invoice | null> {
  const same = await sameInvoices(invoice, invoices);
  const before = (other: Invoice) => (other.createdAt.localeCompare(invoice.createdAt) || other.id.localeCompare(invoice.id)) < 0;
  return same.find((other) => other.reviewState === "approved") ?? same.find(before) ?? null;
}

/** Whether a bank movement already filed under a category may be this invoice's payment: entered too, its cost counts twice. */
export function paymentMayBeFiled(invoice: Invoice, money: MoneyRepository, bank: BankRepository): Promise<boolean> {
  return paymentAlreadyFiled(invoice.businessId, { date: invoice.invoiceDate, total: invoice.total, kind: invoice.kind }, { money, bank });
}

/** Whether the business already knows how to file this supplier: both answers a first approval teaches. */
export function supplierKnown(contact: Contact | null): boolean {
  return Boolean(contact?.defaultHeadingId && contact.defaultGstTreatment);
}
