import type { AccountKey } from "../ledger/contract";
import type { GstTreatment } from "../gst/contract";
import type { BusinessId, UserId } from "../tenancy/types";

export type SalesInvoiceKind = "invoice" | "credit_note";
export type SalesInvoiceStatus = "draft" | "issued" | "void";
export type PaymentStatus = "unpaid" | "part_paid" | "paid";

export interface SalesInvoiceLine {
  lineNo: number;
  description: string;
  /** Decimal text such as "1" or "2.5"; informational, amounts are already totals. */
  quantity: string;
  netPence: number;
  gstPence: number;
  gstTreatment: GstTreatment;
  accountKey: AccountKey;
}

export interface SalesInvoice {
  id: string;
  businessId: BusinessId;
  serialNumber: number;
  /** The client key the invoice was created with (see `shared/client-key`); absent when the request carried none. */
  clientKey?: string | null;
  kind: SalesInvoiceKind;
  creditForId: string | null;
  contactId: string | null;
  customerName: string;
  issueDate: string;
  taxPointDate: string | null;
  dueDate: string | null;
  reference: string | null;
  notes: string | null;
  netPence: number;
  gstPence: number;
  grossPence: number;
  /** Total allocated to the invoice by bank lines, as last reported by `settled()`. */
  paidPence: number;
  paidOn: string | null;
  status: SalesInvoiceStatus;
  issuedAt: string | null;
  voidedAt: string | null;
  writtenOffOn: string | null;
  /** What was written off, split: the net is the loss, the GST waits for relief. */
  badDebtNetPence: number;
  badDebtGstPence: number;
  reliefAcceptedOn: string | null;
  createdBy: UserId | null;
  createdAt: string;
  updatedAt: string;
  lines: SalesInvoiceLine[];
}

export const TAKING_METHODS = ["cash", "card", "transfer", "other"] as const;
export type TakingMethod = (typeof TAKING_METHODS)[number];
export const TAKING_KINDS = ["sales", "service_charge", "tip", "deposit"] as const;
export type TakingKind = (typeof TAKING_KINDS)[number];

export interface Taking {
  id: string;
  businessId: BusinessId;
  /** "<key>/<row number>" of the request that made the row; absent when the request carried no key. */
  clientKey?: string | null;
  takingDate: string;
  method: TakingMethod;
  kind: TakingKind;
  grossPence: number;
  gstPence: number;
  gstTreatment: GstTreatment | null;
  movementId: string | null;
  serviceChargeCompulsory: boolean | null;
  serviceChargePassedToStaff: string | null;
  notes: string | null;
  voidedAt: string | null;
  createdBy: UserId | null;
  createdAt: string;
  updatedAt: string;
}

export interface Settlement {
  id: string;
  businessId: BusinessId;
  settlementDate: string;
  provider: string;
  reference: string | null;
  grossPence: number;
  feesPence: number;
  refundsPence: number;
  payoutPence: number;
  voidedAt: string | null;
  createdBy: UserId | null;
  createdAt: string;
}

export const SALES_ERROR_CODES = [
  "BUSINESS_ACCESS_DENIED",
  "INSUFFICIENT_CAPABILITY",
  "INVALID_SALES_REQUEST",
  "INVOICE_NOT_FOUND",
  "TAKING_NOT_FOUND",
  "SETTLEMENT_NOT_FOUND",
  "SETTLEMENT_RECORDED",
  "INVOICE_NOT_ISSUED",
  "INVOICE_HAS_RECEIPTS",
  "INVOICE_HAS_CREDIT_NOTES",
  "CREDIT_EXCEEDS_INVOICE",
  "GST_NUMBER_REQUIRED",
  "UNKNOWN_INCOME_ACCOUNT",
  "SERVICE_CHARGE_ANSWERS_REQUIRED",
  "CASH_ACCOUNT_REQUIRED",
  "NOTHING_OUTSTANDING",
  "TAKING_HAS_CASH_MOVEMENT",
  "NOT_WRITTEN_OFF",
  "RELIEF_NOT_YET_ELIGIBLE",
  "ALREADY_DONE",
] as const;
export type SalesErrorCode = (typeof SALES_ERROR_CODES)[number];

export class SalesError extends Error {
  readonly name = "SalesError";
  constructor(readonly code: SalesErrorCode, detail?: string) {
    super(detail ? `${code}: ${detail}` : code);
  }
}

/** Paid, part paid or unpaid, from the invoice and what has been credited against it. */
export function paymentStatusOf(invoice: Pick<SalesInvoice, "grossPence" | "paidPence">, creditedPence: number): PaymentStatus {
  const outstanding = invoice.grossPence - creditedPence - invoice.paidPence;
  if (outstanding <= 0) return "paid";
  return invoice.paidPence > 0 ? "part_paid" : "unpaid";
}
