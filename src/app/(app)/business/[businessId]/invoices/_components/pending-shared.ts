/** What an invoice waiting in a list still asks, by the same rules as its own screen (capture-shared). No React here. */
import type { messages } from "@/i18n/config";
import type { PendingInvoice } from "@/modules/invoices/pending-invoices";

import { accountsFor, ESSENTIAL_FIELDS, isUnknownNote, optionsFor, problemWith, proposedPayment, warningsFor, type PaymentAnswer } from "../[invoiceId]/capture-shared";
import { penceOf, type FieldKey, type MoneyAccount } from "../[invoiceId]/review-shared";

type MoneyField = (typeof ESSENTIAL_FIELDS)[number] | "taxAmount";
export type PendingReason =
  | { kind: "unread" | "other" | "creditNote" | "paperKind" | "currency" | "duplicate" | "filed" | "category" | "compare" | "payment" | "unusual" | "note" }
  | { kind: "missing" | "choose" | "check"; field: MoneyField };
export type PendingState = { state: "ready" } | { state: "ask"; question: "receipt" | "unsure" } | { state: "blocked"; reason: PendingReason };

/** The notes on the whole paper that a person must settle, most serious first. */
const NOTE_REASONS = [
  ["paper_other", "other"], ["paper_credit_note", "creditNote"], ["paper_kind_unsure", "paperKind"], ["paper_not_pounds", "currency"],
  ["paper_other_currency", "currency"], ["paper_unusual_total", "unusual"], ["paper_possible_duplicate", "duplicate"], ["paper_payment_filed", "filed"], ["paper_not_proven", "compare"],
] as const;
export type NoteReason = (typeof NOTE_REASONS)[number][1] | "note";

/** A code this screen was never told about stops the invoice too: what it says is not known, so it is no reason to let it through. */
export function noteReasons(warnings: readonly { code: string }[]): NoteReason[] {
  const known: NoteReason[] = NOTE_REASONS.filter(([code]) => warnings.some((warning) => warning.code === code)).map(([, reason]) => reason);
  return warnings.some((warning) => isUnknownNote(warning.code)) ? [...known.filter((reason) => reason !== "compare"), "note", ...known.filter((reason) => reason === "compare")] : [...new Set(known)];
}

/**
 * Whether the invoice can be approved from a list. Whatever its own screen would ask or warn about sends it there: in a
 * list there is nowhere to see the warning. The GST counts too, because a wrong one is claimed.
 */
export function pendingState(invoice: PendingInvoice, headingId: string | null = invoice.headingId): PendingState {
  const blocked = (reason: PendingReason): PendingState => ({ state: "blocked", reason });
  if (invoice.unread) return blocked({ kind: "unread" });
  const notes = noteReasons(invoice.warnings);
  // A receipt is paid already, so whether that payment is in the books is settled when it says how (useBankLine).
  const early = notes.find((note) => note !== "compare" && !(note === "filed" && invoice.isReceipt));
  if (early) return blocked({ kind: early });
  for (const field of [...ESSENTIAL_FIELDS, "taxAmount"] as MoneyField[]) {
    const value = (invoice[field] ?? "").trim();
    if (optionsFor(field, invoice.choices)) return blocked({ kind: "choose", field });
    if (field !== "taxAmount" && value === "") return blocked({ kind: "missing", field });
    if (problemWith(field as FieldKey, value) || warningsFor(field, invoice.warnings).length > 0) return blocked({ kind: "check", field });
    if (field === "total" && !((penceOf(value) ?? 0) > 0)) return blocked({ kind: "check", field });
  }
  if (problemWith("currencyReference", (invoice.currencyReference ?? "").trim() || "GBP") || optionsFor("currencyReference", invoice.choices)) return blocked({ kind: "currency" });
  if (!headingId) return blocked({ kind: "category" });
  if (notes.includes("compare")) return blocked({ kind: "compare" });
  if (invoice.isReceipt) return { state: "ask", question: "receipt" };
  if (invoice.warnings.some((warning) => warning.code === "paper_paid")) return blocked({ kind: "payment" });
  if (invoice.warnings.some((warning) => warning.code === "paper_payment_unsure")) return { state: "ask", question: "unsure" };
  return { state: "ready" };
}

/** A reason in a few words, the same in every list ("The total is missing"). */
export function reasonText(reason: PendingReason, text: (typeof messages)["en"]["capture"]["pending"]): string {
  return "field" in reason ? text[reason.kind][reason.field] : text.reasons[reason.kind];
}

export interface ReceiptAnswer { answer: Exclude<PaymentAnswer, "" | "unpaid">; accountId: string; paidOn: string; amount: string; accountName: string | null }

/**
 * The one-tap answers to "How was it paid?" on a receipt: one per account, and the owner's own money. A receipt is paid on
 * its own date for its own total, so nothing is made up; when either is not known in pounds, only the own-money answer is left.
 */
export function receiptAnswers(invoice: PendingInvoice, accounts: readonly Omit<MoneyAccount, "isActive">[]): ReceiptAnswer[] {
  const proposal = proposedPayment({ invoiceDate: invoice.invoiceDate ?? "", total: invoice.total ?? "", currencyReference: invoice.currencyReference || "GBP" }, []);
  const active = accounts.map((account) => ({ ...account, isActive: true }));
  const from = (answer: "account" | "cash"): ReceiptAnswer[] => {
    const offered = accountsFor(answer, "receipt", active);
    return offered.map((account) => ({ answer, accountId: account.id, paidOn: proposal.paidOn, amount: proposal.amount, accountName: offered.length > 1 ? account.name : null }));
  };
  const paid = proposal.paidOn && proposal.amount ? [...from("account"), ...from("cash")] : [];
  return [...paid, { answer: "own", accountId: "", paidOn: "", amount: "", accountName: null }];
}

/** More accounts than this do not fit in a row: the review's own payment question is used instead. */
export const MAX_ROW_ANSWERS = 4;

/** The pounds a set of invoices adds to the books (a credit note takes away), or null when one is not in pounds. */
export function pendingSum(invoices: readonly PendingInvoice[]): number | null {
  let sum = 0;
  for (const invoice of invoices) {
    const pence = penceOf(invoice.total);
    if (pence === null || (invoice.currencyReference || "GBP").trim().toUpperCase() !== "GBP") return null;
    sum += invoice.kind === "credit_note" ? -pence : pence;
  }
  return sum;
}
