import { formatPence } from "@/modules/accounting/money";

import type { PaymentLineChoice } from "@/modules/invoices/invoice-service";

import { automaticTreatment } from "../[invoiceId]/capture-shared";
import { penceOf, type ApprovalReason, type CodingLine, type FieldKey, type Invoice, type Kind, type Payment } from "../[invoiceId]/review-shared";
import type { AskBankLine } from "./useBankLine";

export type SendResult = { invoice: Invoice } | { code: string; lines?: PaymentLineChoice[] };

const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** One write to the review's route: the server checks the role and every rule again. */
export async function sendReview(invoiceId: string, body: Record<string, unknown>): Promise<SendResult> {
  try {
    const response = await fetch(`/api/invoices/${invoiceId}/review`, json("PATCH", body));
    const result = await response.json() as Invoice & { error?: { code?: string }; lines?: PaymentLineChoice[] };
    return response.ok ? { invoice: result } : { code: result.error?.code ?? "REVIEW_FAILED", ...(result.lines ? { lines: result.lines } : {}) };
  } catch {
    return { code: "NETWORK_ERROR" };
  }
}

/** The one category line, with the GST the paper shows: none on it means none in it. */
export function singleCoding(headingId: string, total: string | null, tax: string | null, stored?: CodingLine, noClaim = false): CodingLine[] | null {
  const pence = penceOf(total);
  if (!headingId || pence === null || pence <= 0) return null;
  return [{ headingId, amount: formatPence(pence), gstTreatment: noClaim ? "unregistered_supplier" : automaticTreatment(tax, stored?.gstTreatment) }];
}

/** The owner left without saying which payment it was: nothing was approved, and there is nothing to tell them. */
export const NOT_SAID = "NOT_SAID";

export interface PaperToApprove {
  invoiceId: string;
  /** What the owner approves is the record: these are saved as checked. */
  fields: Partial<Record<FieldKey, string>>;
  /** The owner said which currency a paper not in pounds goes in; without it the server keeps it waiting. */
  currencyChosen?: boolean;
  taxAmount: string | null;
  kind: Kind;
  /** The category for the whole invoice; null keeps a coding split between several. */
  headingId: string | null;
  storedLine?: CodingLine;
  payment: Payment;
  /** Asked when the bank may already have this payment; without it the paper is left as it was, with PAYMENT_LINE_CHOICE. */
  askBankLine?: AskBankLine;
  /** `updatedAt` of what the owner was looking at: if it has changed since, nothing is saved or approved. */
  seen?: string;
}

/**
 * Approves a paper as it stands, from its own screen or from a list: saves what the owner sees, settles what the paper
 * itself settles (lines that do not add up give way to the printed total; GST with no supplier number is not claimed) and
 * asks the server to approve, which can still refuse.
 */
export async function approvePaper(paper: PaperToApprove, onSaved?: (invoice: Invoice) => void): Promise<{ invoice: Invoice; gstNotClaimed: boolean } | { code: string }> {
  const { invoiceId, headingId } = paper;
  const total = paper.fields.total ?? null;
  const coding = headingId ? singleCoding(headingId, total, paper.taxAmount, paper.storedLine) : null;
  const saved = await sendReview(invoiceId, { approving: true, ...paper.fields, ...(paper.seen ? { seen: paper.seen } : {}), ...(paper.currencyChosen ? { currencyChosen: true } : {}), kind: paper.kind, ...(coding ? { coding } : {}) });
  if ("code" in saved) return saved;
  onSaved?.(saved.invoice);
  let seen = saved.invoice.updatedAt ?? undefined;
  let gstNotClaimed = false;
  try {
    const response = await fetch(`/api/invoices/${invoiceId}/lines`);
    const reasons = response.ok ? (await response.json() as { reasons?: ApprovalReason[] }).reasons ?? [] : [];
    if (reasons.includes("lines_total_mismatch") && !(await fetch(`/api/invoices/${invoiceId}/lines`, json("PUT", { lines: [] }))).ok) return { code: "REVIEW_FAILED" };
    const unclaimed = reasons.includes("supplier_gst_number_missing") && headingId ? singleCoding(headingId, total, null, undefined, true) : null;
    if (unclaimed) {
      const settled = await sendReview(invoiceId, { approving: true, coding: unclaimed, seen });
      if ("code" in settled) return settled;
      seen = settled.invoice.updatedAt ?? undefined;
      onSaved?.(settled.invoice);
      gstNotClaimed = true;
    }
  } catch {
    return { code: "NETWORK_ERROR" };
  }
  let approved = await sendReview(invoiceId, { action: "approve", payment: paper.payment, seen });
  if ("code" in approved && approved.lines && paper.askBankLine) {
    const bankLine = await paper.askBankLine(approved.lines, paper.payment);
    if (bankLine === null) return { code: NOT_SAID };
    approved = await sendReview(invoiceId, { action: "approve", payment: { ...paper.payment, bankLine }, seen });
  }
  return "code" in approved ? approved : { invoice: approved.invoice, gstNotClaimed };
}
