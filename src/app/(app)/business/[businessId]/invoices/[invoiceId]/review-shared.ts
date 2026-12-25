import { messages, type SupportedLocale } from "@/i18n/config";
import { parsePounds } from "@/modules/accounting/money";
import type { GstTreatment } from "@/modules/gst/contract";
import { formatDate, formatMoney } from "@/ui/format";

export type Invoice = Record<string, string | null> & { id: string; reviewState: string; confidenceData: Record<string, number> };
export type CodingLine = { headingId: string; amount: string; gstTreatment?: GstTreatment; gstAmount?: string; isAsset?: boolean };
export type ApprovalReason = keyof typeof messages.en.purchases.gst.reasons;
export type Kind = "invoice" | "credit_note";
export type ReviewPayload = {
  invoice: Invoice;
  coding: CodingLine[];
  suggestedHeadingId: string | null;
  kind: Kind;
  /** `bankLinesPence`: what bank lines matched to it paid, and `typedPence` how much of it are movements typed by hand; absent from an older server. */
  payment?: { bankLinesPence?: number; typedPence?: number };
  document: { originalFileName: string; originalMimeType: string };
  documentDownloadUrl: string;
  /** LH-082: the reader's open warnings, by field (`document`, `lines` or `lines[i].net` are about the whole paper). */
  warnings?: { field: string; code: string }[];
  /** The details the readers did not agree on, with the values to choose from ("" = not on the paper); absent from an older server. */
  choices?: FieldChoice[];
  /** The invoice this one may repeat. */
  repeats?: string | null;
  error?: { code?: string };
};
/** `readable` false: the text printed is no valid value, so choosing it opens the box to correct it. */
export type FieldChoice = { field: string; options: { value: string; readable: boolean }[] };
export type MoneyAccount = { id: string; name: string; kind: "bank" | "cash"; isActive: boolean };
export type PaymentChoice = "" | "paid" | "unpaid" | "paid_privately";
export type Payment = { status: "paid"; accountId: string; paidOn: string; amountDebited: string; bankLine?: string } | { status: "unpaid"; bankLine?: string } | { status: "paid_privately" };
export type Copy = typeof messages.en.invoices;
export type GstCopy = typeof messages.en.purchases.gst;

export const fields = ["supplier", "invoiceNumber", "invoiceDate", "dueDate", "subtotal", "taxAmount", "total", "currencyReference", "notes"] as const;
export type FieldKey = (typeof fields)[number];
/** What the server insists on at approval: filled in, and not marked low confidence (invoice-service.ts). */
export const REQUIRED_FIELDS = ["supplier", "invoiceDate", "total", "currencyReference"] as const satisfies readonly FieldKey[];
export const MIN_APPROVAL_CONFIDENCE = 0.8;
export const MAX_LINES = 20;
export const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key: string) => key in values ? String(values[key]) : match);

export function messageForError(code: string | undefined, copy: Copy): string {
  if (code === "INVALID_INVOICE_STATE") return copy.approvedEditError;
  if (code === "INVOICE_INVALID_FOR_APPROVAL") return copy.approvalRequired;
  if (code === "CURRENCY_NOT_CHOSEN") return copy.currencyNotChosen;
  if (code === "INVOICE_DATE_LOCKED") return copy.invoiceDateLocked;
  if (code === "INVOICE_NOT_FOUND" || code === "DOCUMENT_NOT_FOUND") return copy.notFoundError;
  if (code === "BUSINESS_ACCESS_DENIED" || code === "INSUFFICIENT_CAPABILITY") return copy.accessError;
  if (code === "INVOICE_REPOSITORY_CONFLICT") return copy.conflictError;
  if (code === "NETWORK_ERROR") return copy.networkError;
  return copy.reviewError;
}

/** Plain words for a payment error, shown next to the payment question; null for any other error. */
export function paymentMessageFor(code: string | undefined, copy: Copy): string | null {
  if (code === "PAYMENT_REQUIRED") return copy.paymentRequired;
  if (code === "INVALID_PAYMENT" || code === "INVALID_INVOICE_PAYMENT" || code === "INVALID_INVOICE_REVIEW") return copy.paymentInvalid;
  if (code === "MOVEMENT_OUTSIDE_OPEN_YEAR") return copy.dateOutsideYear;
  if (code === "MONEY_ACCOUNT_NOT_FOUND") return copy.accountNotFound;
  if (code === "MONEY_ACCOUNT_INACTIVE") return copy.accountInactive;
  if (code === "FINANCIAL_YEAR_CLOSED") return copy.yearClosed;
  if (code === "PERIOD_LOCKED") return copy.periodLocked;
  if (code === "PAID_BY_BANK_LINE") return copy.paidByBankLine;
  if (code === "INVOICE_VOIDED") return copy.voidedError;
  if (code === "PAYMENT_LINE_CHOICE") return copy.paymentLineChoice;
  return null;
}

/** Plain words for a coding error, shown next to the category control; null for any other error. */
export function codingMessageFor(code: string | undefined, copy: Copy): string | null {
  if (code === "CODING_REQUIRED") return copy.codingRequired;
  if (code === "CODING_TOTAL_MISMATCH") return copy.codingMismatch;
  if (code === "HEADING_NOT_FOUND" || code === "HEADING_NOT_USABLE") return copy.codingHeadingError;
  if (code === "CODING_DUPLICATE_HEADING") return copy.codingDuplicate;
  if (code === "INVALID_CODING") return copy.codingInvalid;
  return null;
}

/** Plain words for a GST approval error, shown next to the category control; null for any other error. */
export function gstMessageFor(code: string | undefined, gstCopy: GstCopy): string | null {
  return code !== undefined && code in gstCopy.errors ? gstCopy.errors[code as keyof typeof gstCopy.errors] : null;
}

/**
 * What a stored coding line carries beyond its category and amount; empty when the owner chose nothing. Its GST amount is
 * never sent back: the server works it out again from the tax the paper has now.
 */
export function gstExtras(line: CodingLine): Partial<CodingLine> {
  return { ...(line.gstTreatment ? { gstTreatment: line.gstTreatment } : {}), ...(line.isAsset ? { isAsset: true } : {}) };
}

export function penceOf(text: string | undefined | null): number | null {
  try {
    return parsePounds((text ?? "").trim());
  } catch {
    return null;
  }
}

/** The line under the page title: the total and the invoice date, each left out when it is not known. */
export function invoiceDescription(invoice: Invoice, locale: SupportedLocale): string {
  const parts: string[] = [];
  const total = (invoice.total ?? "").trim();
  if (total !== "") {
    const currency = (invoice.currencyReference ?? "").trim();
    const pence = penceOf(total);
    parts.push(pence !== null && (currency === "" || currency.toUpperCase() === "GBP") ? formatMoney(pence) : `${total} ${currency}`.trim());
  }
  const date = invoice.invoiceDate ?? "";
  if (ISO_DAY.test(date)) parts.push(formatDate(date, locale));
  return parts.join(" · ");
}
