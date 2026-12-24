import type { InvoicePaper, InvoiceReading } from "../worker/contract";

/**
 * LH-082: what the local reader saw the paper to be, for the automatic entry (AUT-4) and for the owner's review. A credit
 * note or a paid receipt entered as an unpaid invoice is wrong with every figure right.
 */

/** Only an invoice that shows no payment may go in by itself. "unsure", or a reader that does not say, waits for the person. */
export function isUnpaidInvoice(paper: InvoicePaper | null | undefined): boolean {
  return paper?.kind === "invoice" && paper.payment === "unpaid";
}

/** The books are in pounds and nothing converts, so only an invoice that says GBP may go in by itself; unknown waits. */
export function isInPounds(currencyReference: string | null | undefined): boolean {
  return currencyReference?.trim().toUpperCase() === "GBP";
}

/**
 * Two different local models each read the whole paper and no value is left in doubt. Any other name (the outside model)
 * comes after those two, and of a photo it only saw what the first one copied, so it does not count as another pair of eyes.
 */
export function twoReadersAgree(crossCheck: InvoiceReading["crossCheck"]): boolean {
  if (!crossCheck?.complete || crossCheck.choices.length > 0) return false;
  const [first, second] = crossCheck.readers;
  return first !== undefined && second !== undefined && first !== second;
}

/**
 * Whether the invoice's values are proven, for the automatic entry: every one checked against the PDF's own text
 * (`checks.evidence`), found by a second, different model on every image page (`independentReading`, which says nothing of
 * quantities or the currency: isInPounds is asked apart), or read the same by two different models that read the paper each
 * on its own (`crossCheck`). `checks.secondReader` is not enough: it is the same model asked twice, and can repeat one
 * mistake. The statements' rule is statementProven (../bank/statement-pdf.ts).
 *
 * The third proof must stand on its own: `independentReading` is false not only when a value was not found, but also when
 * the copying model did not fit in memory or could not read the page, and that discarded photos two models had read alike.
 * What was not found, and every value of a blurred photo, comes with a warning, so it is only taken without any.
 */
export function valuesProven(reading: Pick<InvoiceReading, "checks" | "independentReading" | "crossCheck" | "warnings">): boolean {
  return reading.checks?.evidence === true || reading.independentReading === true || (reading.warnings.length === 0 && twoReadersAgree(reading.crossCheck));
}

/** Why the paper is not a plain invoice to pay, as a code the screen translates (capture.warnings), like the reader's warnings. */
export const PAPER_NOTE_CODES = [
  "paper_credit_note", "paper_other", "paper_paid", "paper_receipt", "paper_kind_unsure", "paper_payment_unsure",
  "paper_not_pounds", "paper_no_currency", "paper_not_proven", "paper_new_supplier", "paper_possible_duplicate", "paper_payment_filed",
  "paper_unusual_total", "paper_jersey_pounds", "paper_other_currency",
] as const;
export type PaperNoteCode = (typeof PAPER_NOTE_CODES)[number];

/**
 * What to tell the owner about the kind of paper and its payment; nothing when it is an invoice to pay or an older reader
 * does not say. A payment the reader could not tell is always said on a paper that may be entered as still to pay: silent,
 * the owner could approve as unpaid one that was already paid.
 */
export function paperNotes(paper: InvoicePaper | null | undefined): PaperNoteCode[] {
  if (!paper) return [];
  if (paper.kind === "credit_note") return ["paper_credit_note"];
  if (paper.kind === "other") return ["paper_other"];
  if (paper.payment === "paid") return ["paper_paid"];
  return [
    ...(paper.kind === "receipt" ? ["paper_receipt" as const] : paper.kind === "unsure" ? ["paper_kind_unsure" as const] : []),
    ...(paper.payment === "unsure" ? ["paper_payment_unsure" as const] : []),
  ];
}
