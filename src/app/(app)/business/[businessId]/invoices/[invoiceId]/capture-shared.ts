/**
 * LH-082: the pure rules of the phone review (cards, one question per screen, check answers). No React here, so the
 * unit tests read the same rules the screens use.
 */
import { guideEntry, guideFor, INVOICE_FIELDS, invoiceFieldOrder, type FieldGuideEntry, type PaperKind } from "@/modules/documents/field-guide";

import { PAPER_NOTE_CODES } from "@/modules/invoices/reader-paper";
import { INVOICE_WARNING_CODES, STATEMENT_WARNING_CODES } from "@/modules/worker/contract";
import type { ReadyTally } from "@/ui/primitives/reader-ready";

import { ISO_DAY, MIN_APPROVAL_CONFIDENCE, penceOf, REQUIRED_FIELDS, type FieldKey, type MoneyAccount, type Payment } from "./review-shared";

export type InvoicePaper = Exclude<PaperKind, "bank_statement">;
export type CardStatus = "check" | "ok" | "empty" | "unread";
export type ReaderWarning = { field: string; code: string };
/** The owner's answer to "How was it paid?", in the words of the paper: a receipt says card / cash / own money. */
export type PaymentAnswer = "" | "account" | "cash" | "unpaid" | "own";
/** A step of the one-question-per-screen entry: a stored field or one of the blocks. */
export type StepId = FieldKey | "category" | "gstTreatment" | "payment";

export const AMOUNT_FIELDS: readonly FieldKey[] = ["subtotal", "taxAmount", "total"];
export const DATE_FIELDS: readonly FieldKey[] = ["invoiceDate", "dueDate"];
const isField = (value: string): value is FieldKey => (INVOICE_FIELDS as readonly string[]).includes(value);
export const isRequired = (field: FieldKey) => (REQUIRED_FIELDS as readonly string[]).includes(field);

/** The warnings the reader left on one field. `lines[2].net` and `lines` belong to the paper as a whole, not to a field. */
export function warningsFor(field: string, warnings: readonly ReaderWarning[]): ReaderWarning[] {
  return warnings.filter((warning) => warning.field === field);
}

/** Every warning code of the reader's contract, and the app's notes on what the paper is. Anything else (a newer reader, a damaged answer) gets a general text. */
const KNOWN_WARNING_CODES: ReadonlySet<string> = new Set<string>([...INVOICE_WARNING_CODES, ...STATEMENT_WARNING_CODES, ...PAPER_NOTE_CODES]);

type WarningTexts = Record<string, string> & { document: string; sum_mismatch_total: string };

/** One code's words: its own text when it is a contract code with one, else the general one. Never the code itself. */
function codeText(code: string, texts: WarningTexts): string {
  const own = KNOWN_WARNING_CODES.has(code) ? texts[code] : undefined;
  return own ?? texts.other ?? texts.document;
}

/** The reader's warnings on one field in words (the phone cards and the full form say the same), or undefined. */
export function warningText(field: string, warnings: readonly ReaderWarning[], texts: WarningTexts): string | undefined {
  const found = warningsFor(field, warnings);
  if (found.length === 0) return undefined;
  return [...new Set(found.map((warning) => warning.code === "sum_mismatch" && field === "total" ? texts.sum_mismatch_total : codeText(warning.code, texts)))].join(". ");
}

/**
 * What the reader noted about the paper as a whole, in words, once each: its lines (too many to read, not adding up, a
 * value not found as printed) or the document (two readings that differ). An unknown code gets the general note.
 */
export function paperWarningTexts(warnings: readonly ReaderWarning[], texts: WarningTexts, chosen?: InvoicePaper | "credit_note"): string[] {
  const words = (warning: ReaderWarning): string => {
    switch (warning.code) {
      case "too_many_lines": return texts.too_many_lines ?? texts.document;
      case "sum_mismatch": return texts.lines ?? texts.document;
      case "not_in_document": return texts.paper_not_in_document ?? texts.document;
      case "readers_disagree": return texts.paper_readers_disagree ?? texts.document;
      // Any other code is a note about the paper: check every detail.
      default: return KNOWN_WARNING_CODES.has(warning.code) ? texts[warning.code] ?? texts.document : texts.document;
    }
  };
  return [...new Set(paperWarnings(warnings, chosen).map(words))];
}

/** What the owner has already said by choosing the type of paper, so the reader's note says nothing new. */
const ALREADY_SAID: Partial<Record<InvoicePaper | "credit_note", readonly string[]>> = { receipt: ["paper_receipt", "paper_paid", "paper_kind_unsure"], credit_note: ["paper_credit_note", "paper_kind_unsure", "paper_payment_unsure"] };

/** The warnings about the whole paper (the lines, or the document itself), less what the owner's chosen type already says. */
export function paperWarnings(warnings: readonly ReaderWarning[], chosen?: InvoicePaper | "credit_note"): ReaderWarning[] {
  return warnings.filter((warning) => !isField(warning.field) && !(chosen && ALREADY_SAID[chosen]?.includes(warning.code)));
}

/**
 * The status of a field card, in words (never a percentage): a warning always means "Check this"; an empty required
 * field "Could not be read"; an empty optional one "Empty"; a value below the approval confidence (every local reading
 * is 0.79 today) "Check this"; anything else "OK".
 */
export function cardStatus(field: FieldKey, value: string, confidence: Record<string, number> | undefined, warnings: readonly ReaderWarning[]): CardStatus {
  if (warningsFor(field, warnings).length > 0) return "check";
  if (value.trim() === "") return isRequired(field) ? "unread" : "empty";
  const score = confidence?.[field];
  if (score !== undefined && score < MIN_APPROVAL_CONFIDENCE) return "check";
  return "ok";
}

/** True while the card still waits for the owner. An empty optional field does not. */
export const isPending = (status: CardStatus) => status === "check" || status === "unread";

/**
 * The cards a paper shows, in its order, each with its status. A required field kept for the summary (a receipt's
 * currency) gets a card too while it still waits, so nothing that blocks approval is out of sight.
 */
export function cardsFor(paper: InvoicePaper, values: Record<string, string>, confidence: Record<string, number> | undefined, warnings: readonly ReaderWarning[]): { field: FieldKey; status: CardStatus; entry: FieldGuideEntry }[] {
  const card = (field: FieldKey) => ({ field, status: cardStatus(field, values[field] ?? "", confidence, warnings), entry: guideEntry(paper, field)! });
  const shown = invoiceFieldOrder(paper).map(card);
  const waiting = invoiceFieldOrder(paper, { includeSummaryOnly: true })
    .filter((field) => isRequired(field) && !shown.some((existing) => existing.field === field))
    .map(card)
    .filter((candidate) => isPending(candidate.status));
  return [...shown, ...waiting];
}

/**
 * What a paper just read still asks of the owner, for "Ready for review: …": `missing` required details left empty
 * (warned or not: they block approval until filled in), `toCheck` the other cards waiting for a look, and `notes` the
 * reader's warnings about the paper as a whole. "Everything was read" only when all three are 0.
 */
export function readingTally(paper: InvoicePaper, values: Record<string, string>, confidence: Record<string, number> | undefined, warnings: readonly ReaderWarning[]): ReadyTally {
  let missing = 0;
  let toCheck = 0;
  for (const card of cardsFor(paper, values, confidence, warnings)) {
    if (!isPending(card.status)) continue;
    if (isRequired(card.field) && (values[card.field] ?? "").trim() === "") missing += 1;
    else toCheck += 1;
  }
  return { missing, toCheck, notes: paperWarnings(warnings, paper).length };
}

/**
 * The fields "Confirm the ones that look right" confirms in one go: still waiting, filled in, and with no warning
 * (a warned field always gets its own look).
 */
export function confirmableFields(paper: InvoicePaper, values: Record<string, string>, confidence: Record<string, number> | undefined, warnings: readonly ReaderWarning[]): FieldKey[] {
  return cardsFor(paper, values, confidence, warnings)
    .filter((card) => card.status === "check" && (values[card.field] ?? "").trim() !== "" && warningsFor(card.field, warnings).length === 0)
    .map((card) => card.field);
}

/** The required fields a summary row would still flag: empty, warned or not yet confirmed. Shown before approving. */
export function blockingFields(values: Record<string, string>, confidence: Record<string, number> | undefined, warnings: readonly ReaderWarning[]): FieldKey[] {
  return REQUIRED_FIELDS.filter((field) => isPending(cardStatus(field, values[field] ?? "", confidence, warnings)));
}

/**
 * The questions of the step-by-step entry: only what is missing or failed (read details are checked on the summary).
 * Fields first, in the paper's order (not the ones kept for "More details"), then the category, the GST treatment and
 * the payment when they are not answered yet.
 */
export function manualSteps(paper: InvoicePaper, values: Record<string, string>, warnings: readonly ReaderWarning[], answered: { category: boolean; gstTreatment: boolean; payment: boolean }): StepId[] {
  const steps: StepId[] = [];
  for (const entry of guideFor(paper)) {
    // Kept for the summary, unless the server needs it and the reader warned about it.
    if (entry.summaryOnly && !(isField(entry.field) && isRequired(entry.field) && warningsFor(entry.field, warnings).length > 0)) continue;
    if (isField(entry.field)) {
      if ((values[entry.field] ?? "").trim() === "" || warningsFor(entry.field, warnings).length > 0) steps.push(entry.field);
    } else if (entry.field === "category" && !answered.category) steps.push("category");
    else if (entry.field === "gstTreatment" && !answered.gstTreatment) steps.push("gstTreatment");
    else if (entry.field === "payment" && !answered.payment) steps.push("payment");
  }
  return steps;
}

/** Where to resume: the first step not answered yet (a field still empty, a block not chosen), or the end. */
export function resumeIndex(steps: readonly StepId[], values: Record<string, string>, answered: { category: boolean; gstTreatment: boolean; payment: boolean }, visited: ReadonlySet<StepId> = new Set()): number {
  const index = steps.findIndex((step) => {
    if (step === "category" || step === "gstTreatment" || step === "payment") return !answered[step];
    return (values[step] ?? "").trim() === "" && !(visited.has(step) && !isRequired(step));
  });
  return index === -1 ? steps.length : index;
}

export type FieldProblem = "required" | "amount" | "date" | "currency";

/** What is wrong with an answer before it is sent, or null. Formats are the server's: pounds with two decimals, ISO days. */
export function problemWith(field: FieldKey, value: string): FieldProblem | null {
  const text = value.trim();
  if (text === "") return isRequired(field) ? "required" : null;
  if (AMOUNT_FIELDS.includes(field)) {
    const pence = penceOf(text);
    return pence === null || pence < 0 ? "amount" : null;
  }
  if (DATE_FIELDS.includes(field)) return isRealIsoDay(text) ? null : "date";
  if (field === "currencyReference") return /^[A-Z]{3}$/.test(text) ? null : "currency";
  return null;
}

export function isRealIsoDay(text: string): boolean {
  if (!ISO_DAY.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

/** "84.00 − 4.00 = 80.00": the subtotal proposed from what the owner already gave (WCAG 3.3.7, no redundant entry). */
export function proposedSubtotal(total: string, tax: string): string | null {
  const totalPence = penceOf(total);
  const taxPence = penceOf(tax);
  if (totalPence === null || taxPence === null || totalPence <= 0 || taxPence < 0 || taxPence > totalPence) return null;
  const net = totalPence - taxPence;
  return `${Math.trunc(net / 100)}.${String(net % 100).padStart(2, "0")}`;
}

/**
 * The answers proposed for "How was it paid?": the paper's date and, in pounds, its total; the account when only one
 * can be chosen. `accounts` are the ones the answer pays from (accountsFor).
 */
export function proposedPayment(values: Record<string, string>, accounts: readonly MoneyAccount[]): { accountId: string; paidOn: string; amount: string } {
  const active = accounts.filter((account) => account.isActive);
  const inPounds = (values.currencyReference ?? "").trim().toUpperCase() === "GBP";
  const totalPence = penceOf(values.total);
  return {
    accountId: active.length === 1 ? active[0].id : "",
    paidOn: isRealIsoDay(values.invoiceDate ?? "") ? values.invoiceDate : "",
    amount: inPounds && totalPence !== null && totalPence > 0 ? `${Math.trunc(totalPence / 100)}.${String(totalPence % 100).padStart(2, "0")}` : "",
  };
}

/** The accounts an answer pays from: a receipt's "business card" is a bank account, "business cash" a cash one. */
export function accountsFor(answer: PaymentAnswer, paper: InvoicePaper, accounts: readonly MoneyAccount[]): MoneyAccount[] {
  const active = accounts.filter((account) => account.isActive);
  if (paper === "receipt" && answer === "account") return active.filter((account) => account.kind === "bank");
  if (paper === "receipt" && answer === "cash") return active.filter((account) => account.kind === "cash");
  return active;
}

/** The payment the server is sent, or a reason it cannot be sent yet. */
export function paymentFrom(answer: PaymentAnswer, accountId: string, paidOn: string, amount: string): Payment | "choose" | "invalid" {
  if (answer === "") return "choose";
  if (answer === "unpaid") return { status: "unpaid" };
  if (answer === "own") return { status: "paid_privately" };
  const pence = penceOf(amount);
  if (!accountId || !isRealIsoDay(paidOn) || pence === null || pence <= 0) return "invalid";
  return { status: "paid", accountId, paidOn, amountDebited: `${Math.trunc(pence / 100)}.${String(pence % 100).padStart(2, "0")}` };
}

/** The answer a stored payment stands for, so that an invoice opened again shows what was chosen. */
export function answerFromStored(status: string | null | undefined, account: MoneyAccount | undefined): PaymentAnswer {
  if (status === "paid") return account?.kind === "cash" ? "cash" : "account";
  if (status === "unpaid") return "unpaid";
  if (status === "paid_privately") return "own";
  return "";
}

/** Keeps the ids used lately at the front, without repeats, at most `max`. */
export function rememberRecent(list: readonly string[], id: string, max = 6): string[] {
  return [id, ...list.filter((existing) => existing !== id)].slice(0, max);
}

export const isPaperParam = (value: string | null | undefined): value is InvoicePaper => value === "invoice" || value === "receipt";
export { ISO_DAY };
