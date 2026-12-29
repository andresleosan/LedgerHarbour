"use client";

import type { ReactNode } from "react";

import { messages, type SupportedLocale } from "@/i18n/config";
import type { PendingInvoice } from "@/modules/invoices/pending-invoices";

import { codingMessageFor, gstMessageFor, messageForError, paymentMessageFor, type Invoice, type Payment } from "../[invoiceId]/review-shared";
import { approvePaper, NOT_SAID } from "./approve-paper";
import { approvedPaper, type ApprovedPaper } from "./useApprovedToast";
import { useBankLine } from "./useBankLine";

export interface ApproveRowOptions {
  /** One by itself: the owner can be asked which bank payment is its own. */
  alone?: boolean;
  onSaved?(saved: Invoice): void;
}

/** Approves an invoice from its line in a list, through the same steps and checks as its own screen. */
export function useApproveRow(locale: SupportedLocale): {
  /** Approved, or why not in words; "" when the owner left without saying which payment it was. */
  approveRow(invoice: PendingInvoice, payment: Payment, options?: ApproveRowOptions): Promise<ApprovedPaper | string>;
  nameOf(invoice: PendingInvoice): string;
  bankLineDialog: ReactNode;
} {
  const text = messages[locale].capture.pending;
  const [askBankLine, bankLineDialog] = useBankLine(locale);
  const nameOf = (invoice: PendingInvoice) => invoice.supplier?.trim() || text.unknown;
  const failureText = (code: string) => {
    if (code === "INVOICE_REPOSITORY_CONFLICT") return text.changed;
    const copy = messages[locale].invoices;
    return codingMessageFor(code, copy) ?? gstMessageFor(code, messages[locale].purchases.gst) ?? paymentMessageFor(code, copy) ?? messageForError(code, copy);
  };
  const approveRow = async (invoice: PendingInvoice, payment: Payment, { alone = false, onSaved }: ApproveRowOptions = {}): Promise<ApprovedPaper | string> => {
    const outcome = await approvePaper({
      invoiceId: invoice.id, seen: invoice.updatedAt, kind: invoice.kind, taxAmount: invoice.taxAmount, payment, storedLine: invoice.coding[0], ...(alone ? { askBankLine } : {}),
      headingId: invoice.coding.length > 1 ? null : invoice.headingId,
      fields: { supplier: invoice.supplier ?? "", invoiceDate: invoice.invoiceDate ?? "", total: invoice.total ?? "", currencyReference: invoice.currencyReference || "GBP" },
    }, onSaved);
    return "code" in outcome ? outcome.code === NOT_SAID ? "" : failureText(outcome.code) : approvedPaper(outcome.invoice, nameOf(invoice));
  };
  return { approveRow, nameOf, bankLineDialog };
}
