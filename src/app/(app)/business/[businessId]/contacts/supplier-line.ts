import { messages, type SupportedLocale } from "@/i18n/config";
import { isAbroad } from "@/modules/invoices/payment-shares";
import { isPendingInvoice } from "@/modules/invoices/pending-invoices";
import type { SupplierInvoices } from "@/modules/purchases/supplier-invoices";
import { formatMoney } from "@/ui/format";

import { inYourFavour, lacksPayment } from "../invoices/_components/invoice-text";

type Supplier = Pick<SupplierInvoices, "invoices" | "unpaidPence">;

const join = (parts: (string | null)[]) => parts.filter(Boolean).join(" · ");
const toReview = ({ invoices }: Supplier, locale: SupportedLocale) => {
  const waiting = invoices.filter(isPendingInvoice).length;
  return waiting > 0 ? messages[locale].purchases.contacts.toReview.replace("{n}", String(waiting)) : null;
};
const unpaid = ({ invoices }: Supplier) => invoices.filter((invoice) => invoice.reviewState === "approved" && !invoice.voidedAt && invoice.paymentStatus === "unpaid");
/** The server adds euros as if they were pounds: with one of those among what is unpaid, its sum is not said. */
const mixed = (supplier: Supplier) => unpaid(supplier).some(isAbroad);
const inFavour = (supplier: Supplier, locale: SupportedLocale) => (supplier.unpaidPence < 0 && !mixed(supplier) ? messages[locale].purchases.contacts.credit.replace("{amount}", formatMoney(-supplier.unpaidPence)) : null);

/** What is owed to it: the sum, or how many are left to pay when they are not all in pounds. Null when nothing is. */
export function supplierOwed(supplier: Supplier): string | null {
  if (!mixed(supplier)) return supplier.unpaidPence > 0 ? formatMoney(supplier.unpaidPence) : null;
  const count = unpaid(supplier).filter((invoice) => !lacksPayment(invoice) && !inYourFavour(invoice)).length;
  return count > 0 ? String(count) : null;
}

/** In the list, beside what is owed: "3 invoices · 1 to review". */
export function supplierDetail(supplier: Supplier, locale: SupportedLocale): string {
  const copy = messages[locale].purchases.contacts;
  const { length } = supplier.invoices;
  return join([length === 0 ? copy.noInvoices : length === 1 ? copy.oneInvoice : copy.manyInvoices.replace("{count}", String(length)), toReview(supplier, locale), inFavour(supplier, locale)]);
}

/** Under its name on its own page: "£120.00 to pay · 1 to review". Nothing to pay is only said when nothing is left to look at. */
export function supplierSummary(supplier: Supplier, locale: SupportedLocale): string {
  const copy = messages[locale].purchases.contacts;
  const owed = supplierOwed(supplier);
  const said = join([owed ? copy.toPay.replace("{amount}", owed) : inFavour(supplier, locale), toReview(supplier, locale)]);
  return said || (supplier.invoices.length > 0 ? copy.nothingToPay : "");
}
