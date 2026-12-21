/**
 * LH-082: the field guide. Pure data that says, for each kind of paper, which details the owner is asked for, in which
 * order, with which control, whether they are required, what fills them by default and where on the paper they usually
 * are. The review cards (P3), the one-question-per-screen entry (P5) and the "check your answers" summary (P7) all read
 * it; the words live in the `capture` message namespace under `fields.<paper>.<field>` (the entry's `helpKey`).
 *
 * A new kind of paper (a loan, a payslip…) is one more list here plus its texts: no new component.
 */

/** The papers the guide covers. A receipt is the same invoice record as an invoice; only the presentation changes. */
export const PAPER_KINDS = ["invoice", "receipt", "bank_statement"] as const;
export type PaperKind = (typeof PAPER_KINDS)[number];

/**
 * Where a detail usually is, as a fixed zone of a schematic sheet, common to every paper. The sketch (PaperSketch)
 * marks the zone; the words come from `capture.zones.<zone>`.
 */
export const DOC_ZONES = ["top-left", "top-right", "header-centre", "table", "bottom-right", "footer", "right-margin", "whole-page"] as const;
export type DocZone = (typeof DOC_ZONES)[number];

/**
 * How the detail is asked: one tap (`choice`: cards or a segmented choice), a money amount (`amount`, decimal keyboard),
 * a signed amount (`signed-amount`: in credit / overdrawn), a date (shortcuts plus the native date picker), short text,
 * a currency (cards plus three letters), a category (`category`: suggested, recent and a searchable list), or nothing to
 * type because it is only shown (`read-only`).
 */
export const FIELD_CONTROLS = ["choice", "text", "amount", "signed-amount", "date", "currency", "category", "read-only"] as const;
export type FieldControl = (typeof FIELD_CONTROLS)[number];

/** Where a value can come from when the owner has not given one: proposed, never applied without their tap. */
export type DefaultSource = "gbp" | "total-minus-tax" | "invoice-date" | "total" | "only-account" | "invoice";

/** A shortcut that answers an optional or awkward question with one tap. */
export type Shortcut = "no-tax" | "no-number" | "plus-30-days" | "same-as-invoice" | "today" | "yesterday";

export interface FieldGuideEntry {
  /** The stored field (the invoice draft's key, or the statement reading's key), or one of the review blocks. */
  field: string;
  control: FieldControl;
  /** The server needs it before it approves (or the statement before it is confirmed). */
  required: boolean;
  /** The zones of the sketch to mark; the first is the main one. */
  zones: readonly [DocZone, ...DocZone[]];
  defaultFrom?: DefaultSource;
  shortcuts?: readonly Shortcut[];
  /** The key of its words under `capture.fields`: `<paper>.<field>`. */
  helpKey: string;
  /** Not asked as a step: it is only in the summary, under "More details". */
  summaryOnly?: boolean;
  /** Text typed in capitals (references mixing letters and digits). */
  capitals?: boolean;
}

/** The invoice fields as stored, in the order the review shows them. Mirrors `fields` in review-shared.ts. */
export const INVOICE_FIELDS = ["supplier", "invoiceNumber", "invoiceDate", "dueDate", "subtotal", "taxAmount", "total", "currencyReference", "notes"] as const;
export type InvoiceFieldKey = (typeof INVOICE_FIELDS)[number];

/** The blocks of the review that are not a single stored field. */
export const REVIEW_BLOCKS = ["kind", "category", "gstTreatment", "payment"] as const;
export type ReviewBlock = (typeof REVIEW_BLOCKS)[number];

/** The statement reading's fields (statementReadingSchema) plus the account it goes to. */
export const STATEMENT_FIELDS = ["bankName", "accountNumber", "periodStart", "periodEnd", "openingBalance", "closingBalance", "pages", "targetAccount"] as const;

const entry = (paper: PaperKind, field: string, control: FieldControl, required: boolean, zones: FieldGuideEntry["zones"], extra: Partial<FieldGuideEntry> = {}): FieldGuideEntry => ({ field, control, required, zones, helpKey: `${paper}.${field}`, ...extra });

const INVOICE_GUIDE: readonly FieldGuideEntry[] = [
  entry("invoice", "kind", "choice", true, ["header-centre"], { defaultFrom: "invoice" }),
  entry("invoice", "supplier", "text", true, ["top-left"]),
  entry("invoice", "invoiceNumber", "text", true, ["top-right"], { capitals: true }),
  entry("invoice", "invoiceDate", "date", true, ["top-right"], { shortcuts: ["today", "yesterday"] }),
  entry("invoice", "dueDate", "date", false, ["top-right"], { shortcuts: ["same-as-invoice", "plus-30-days"] }),
  entry("invoice", "currencyReference", "currency", true, ["bottom-right"], { defaultFrom: "gbp" }),
  entry("invoice", "total", "amount", true, ["bottom-right"]),
  entry("invoice", "taxAmount", "amount", false, ["bottom-right"], { shortcuts: ["no-tax"] }),
  entry("invoice", "subtotal", "amount", false, ["bottom-right"], { defaultFrom: "total-minus-tax" }),
  entry("invoice", "notes", "text", false, ["whole-page"], { summaryOnly: true }),
  entry("invoice", "category", "category", true, ["table"]),
  entry("invoice", "gstTreatment", "choice", false, ["top-left", "bottom-right"]),
  entry("invoice", "payment", "choice", true, ["footer"], { defaultFrom: "only-account" }),
];

const RECEIPT_GUIDE: readonly FieldGuideEntry[] = [
  entry("receipt", "supplier", "text", true, ["header-centre"]),
  entry("receipt", "invoiceDate", "date", true, ["footer"], { shortcuts: ["today", "yesterday"] }),
  entry("receipt", "total", "amount", true, ["bottom-right"]),
  entry("receipt", "taxAmount", "amount", false, ["bottom-right"], { shortcuts: ["no-tax"] }),
  entry("receipt", "invoiceNumber", "text", true, ["footer"], { capitals: true, shortcuts: ["no-number"] }),
  entry("receipt", "currencyReference", "currency", true, ["bottom-right"], { defaultFrom: "gbp", summaryOnly: true }),
  entry("receipt", "dueDate", "date", false, ["top-right"], { summaryOnly: true }),
  entry("receipt", "subtotal", "amount", false, ["bottom-right"], { summaryOnly: true, defaultFrom: "total-minus-tax" }),
  entry("receipt", "notes", "text", false, ["whole-page"], { summaryOnly: true }),
  entry("receipt", "category", "category", true, ["table"]),
  entry("receipt", "gstTreatment", "choice", false, ["bottom-right"]),
  entry("receipt", "payment", "choice", true, ["footer"], { defaultFrom: "only-account" }),
];

const STATEMENT_GUIDE: readonly FieldGuideEntry[] = [
  entry("bank_statement", "bankName", "text", true, ["top-left"]),
  entry("bank_statement", "accountNumber", "read-only", false, ["top-right"]),
  entry("bank_statement", "periodStart", "date", true, ["top-right"]),
  entry("bank_statement", "periodEnd", "date", true, ["top-right"]),
  entry("bank_statement", "openingBalance", "signed-amount", true, ["table"]),
  entry("bank_statement", "closingBalance", "signed-amount", true, ["right-margin"]),
  entry("bank_statement", "targetAccount", "choice", true, ["top-right"]),
  entry("bank_statement", "pages", "read-only", true, ["table"]),
];

export const FIELD_GUIDE: Readonly<Record<PaperKind, readonly FieldGuideEntry[]>> = {
  invoice: INVOICE_GUIDE,
  receipt: RECEIPT_GUIDE,
  bank_statement: STATEMENT_GUIDE,
};

export function guideFor(paper: PaperKind): readonly FieldGuideEntry[] {
  return FIELD_GUIDE[paper];
}

export function guideEntry(paper: PaperKind, field: string): FieldGuideEntry | undefined {
  return FIELD_GUIDE[paper].find((candidate) => candidate.field === field);
}

/** The stored invoice fields of a paper, in its order: what the review cards show. */
export function invoiceFieldOrder(paper: Exclude<PaperKind, "bank_statement">, options: { includeSummaryOnly?: boolean } = {}): InvoiceFieldKey[] {
  return FIELD_GUIDE[paper]
    .filter((candidate) => (INVOICE_FIELDS as readonly string[]).includes(candidate.field) && (options.includeSummaryOnly || !candidate.summaryOnly))
    .map((candidate) => candidate.field as InvoiceFieldKey);
}

export function isPaperKind(value: unknown): value is PaperKind {
  return typeof value === "string" && (PAPER_KINDS as readonly string[]).includes(value);
}

/**
 * The number the app gives a receipt that has none ("No number"). The server needs an invoice number before it approves;
 * this one is made from what the owner already gave, so it needs no new column and no server change:
 *
 *   `TICKET-<date as YYYYMMDD>-<first 6 letters or digits of the invoice id, in capitals>`  e.g. `TICKET-20260314-3F9A2C`
 *
 * The date is the receipt's date (or today, when it has none yet); the id part keeps two receipts of the same day apart.
 * It is plain text in the invoice number, so the owner can still change it.
 */
export function receiptNumberFor(invoiceId: string, date: string | null | undefined, today: Date = new Date()): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date ?? "") ? (date as string).replace(/-/g, "") : today.toISOString().slice(0, 10).replace(/-/g, "");
  const tail = invoiceId.replace(/[^a-z0-9]/gi, "").slice(0, 6).toUpperCase() || "000000";
  return `TICKET-${day}-${tail}`;
}

export const RECEIPT_NUMBER_PATTERN = /^TICKET-\d{8}-[A-Z0-9]{1,6}$/;
