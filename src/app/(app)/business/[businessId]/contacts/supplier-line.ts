import { messages, type SupportedLocale } from "@/i18n/config";
import type { SupplierInvoices } from "@/modules/purchases/supplier-invoices";
import { formatMoney } from "@/ui/format";

/** "3 invoices · £126.00 unpaid". */
export function supplierLine({ invoices, unpaidPence }: Pick<SupplierInvoices, "invoices" | "unpaidPence">, locale: SupportedLocale): string {
  const copy = messages[locale].purchases.contacts;
  return [
    invoices.length === 0 ? copy.noInvoices : invoices.length === 1 ? copy.oneInvoice : copy.manyInvoices.replace("{count}", String(invoices.length)),
    unpaidPence > 0 ? copy.unpaid.replace("{amount}", formatMoney(unpaidPence)) : unpaidPence < 0 ? copy.credit.replace("{amount}", formatMoney(-unpaidPence)) : null,
  ].filter(Boolean).join(" · ");
}
