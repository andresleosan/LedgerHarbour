import { formatPence, parsePounds } from "../accounting/money";
import { splitGst } from "../gst/contract";
import type { ProfileAt } from "../profile/contract";
import { penceRuleAt } from "../rules/rules";
import type { InvoiceCodingLine } from "../invoices/invoice-coding-repository";
import { shareDebit } from "../invoices/payment-shares";
import { linesDifferFromTotal } from "./lines";
import type { PurchaseLine } from "./repository";

export type ReviewReason = "lines_total_mismatch" | "gst_treatment_missing" | "supplier_gst_number_missing" | "gst_not_on_paper";

function penceOf(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  try {
    const parsed = parsePounds(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** Rounding line by line can take the GST printed on a paper this far over the rate on its total. */
const ROUNDING_PENCE = 10;

/** The figures a paper prints: they say what of it may be claimed. */
interface PrintedFigures { taxAmount: string | null; subtotal?: string | null }

/**
 * What the tax printed on a paper is for a business in Jersey: its GST, up to the rate on the whole paper (less when part
 * of it carries none); "none" to claim, when it is nil or more than that and proven (it adds up to the total, or is the
 * UK's VAT, a fifth on top): another country's; or "unclear", more than Jersey charges with nothing to prove it.
 */
async function printedTax(taxPence: number, paper: PrintedFigures, grossPence: number, profile: ProfileAt, date: string): Promise<"gst" | "none" | "unclear"> {
  if (taxPence === 0) return "none";
  if (taxPence < 0) return "unclear";
  if (taxPence <= (await splitGst({ profile, date, treatment: "standard", grossPence })).gstPence + ROUNDING_PENCE) return "gst";
  return penceOf(paper.subtotal) === grossPence - taxPence || Math.abs(taxPence - grossPence / 6) <= ROUNDING_PENCE ? "none" : "unclear";
}

const grossOf = (lines: readonly InvoiceCodingLine[]) => lines.reduce((sum, line) => sum + parsePounds(line.amount), 0);

/**
 * Gives every coding line that has a treatment its GST. A line the owner (or the document) already gave
 * a GST amount keeps it; otherwise the amount comes from `splitGst`, which is nil when the business was
 * not registered on the invoice date (GST-11). When the document states its GST and every standard-rated
 * amount was computed, the document's figure wins: a penny a line or less goes on the largest line, and one that is
 * smaller (part of the paper carries no GST) is shared out. A document with no GST of Jersey claims none.
 */
export async function fillCodingGst(
  lines: readonly InvoiceCodingLine[],
  context: PrintedFigures & { profile: ProfileAt; date: string | null },
): Promise<InvoiceCodingLine[]> {
  if (context.date === null) return lines.map((line) => ({ ...line }));
  const date = context.date;
  const result: InvoiceCodingLine[] = lines.map((line) => ({ ...line }));
  const computed: number[] = [];
  for (let index = 0; index < result.length; index += 1) {
    const line = result[index];
    if (line.gstTreatment === undefined) continue;
    if (line.gstAmount === undefined) {
      const split = await splitGst({ profile: context.profile, date, treatment: line.gstTreatment, grossPence: parsePounds(line.amount) });
      line.gstAmount = formatPence(split.gstPence);
      if (line.gstTreatment === "standard") computed.push(index);
    }
  }
  const documentGst = penceOf(context.taxAmount);
  const standard = result.flatMap((line, index) => (line.gstTreatment === "standard" ? [index] : []));
  if (!context.profile.gst.registered || documentGst === null || standard.length === 0) return result;
  const printed = await printedTax(documentGst, context, grossOf(result), context.profile, date);
  if (printed === "none") for (const index of standard) result[index].gstAmount = "0.00";
  if (printed !== "gst" || computed.length < standard.length) return result;
  const difference = documentGst - computed.reduce((sum, index) => sum + parsePounds(result[index].gstAmount!), 0);
  if (difference !== 0 && Math.abs(difference) <= computed.length) {
    const target = computed.reduce((best, index) => (parsePounds(result[index].amount) > parsePounds(result[best].amount) ? index : best), computed[0]);
    result[target].gstAmount = formatPence(parsePounds(result[target].gstAmount!) + difference);
  } else if (difference < 0) {
    const shares = shareDebit(computed.map((index) => parsePounds(result[index].amount)), documentGst);
    computed.forEach((index, at) => { result[index].gstAmount = formatPence(shares[at]); });
  }
  return result;
}

/**
 * Codings for an invoice from its lines: lines under one heading add up to one coding (an invoice has one
 * coding per heading), carrying the GST inside the gross. A line with no heading takes `defaults`.
 */
export function codingsFromLines(
  lines: readonly PurchaseLine[],
  defaults: { headingId: string; gstTreatment: InvoiceCodingLine["gstTreatment"] },
): InvoiceCodingLine[] {
  const groups = new Map<string, { gross: number; gst: number; largestNet: number; treatment: InvoiceCodingLine["gstTreatment"] }>();
  for (const line of lines) {
    const headingId = line.headingId ?? defaults.headingId;
    const group = groups.get(headingId) ?? { gross: 0, gst: 0, largestNet: -1, treatment: defaults.gstTreatment };
    group.gross += line.netPence + line.gstPence;
    group.gst += line.gstPence;
    // A heading shared by lines of different treatments is coded as its largest line's.
    if (line.netPence > group.largestNet) {
      group.largestNet = line.netPence;
      group.treatment = line.gstTreatment ?? defaults.gstTreatment;
    }
    groups.set(headingId, group);
  }
  return [...groups].map(([headingId, group]) => ({
    headingId,
    amount: formatPence(group.gross),
    ...(group.treatment === undefined ? {} : { gstTreatment: group.treatment, gstAmount: formatPence(group.gst) }),
  }));
}

/**
 * What stops an invoice from being approved as it stands (AUT-5, GST-2). Reasons never depend on how
 * well a field was read; they depend on the figures and on what the document proves.
 */
export async function reviewReasons(input: {
  invoice: PrintedFigures & { total: string | null; invoiceDate: string | null; supplierGstNumber?: string | null };
  lines: readonly PurchaseLine[];
  codings: readonly InvoiceCodingLine[];
  profile: ProfileAt;
}): Promise<ReviewReason[]> {
  const reasons: ReviewReason[] = [];
  const { invoice, lines, codings, profile } = input;
  if (linesDifferFromTotal(lines, invoice.total)) reasons.push("lines_total_mismatch");
  // An unregistered business claims no GST, so there is nothing to prove and no rule to read.
  if (!profile.gst.registered || invoice.invoiceDate === null) return reasons;
  if (codings.some((coding) => coding.gstTreatment === undefined)) reasons.push("gst_treatment_missing");
  const claimedPence = codings.reduce((sum, coding) => sum + (coding.gstTreatment === "standard" ? penceOf(coding.gstAmount) ?? 0 : 0), 0);
  if (claimedPence > 0 && !invoice.supplierGstNumber?.trim()) {
    const totalPence = penceOf(invoice.total);
    const limit = await penceRuleAt("gst.simplified_invoice_limit", invoice.invoiceDate);
    // A simplified retail receipt within the limit needs no supplier GST number.
    if (totalPence === null || totalPence > limit) reasons.push("supplier_gst_number_missing");
  }
  const documentGst = penceOf(invoice.taxAmount);
  if (claimedPence > 0 && documentGst !== null
    && (claimedPence > documentGst + codings.length || (await printedTax(documentGst, invoice, grossOf(codings), profile, invoice.invoiceDate)) !== "gst")) reasons.push("gst_not_on_paper");
  return reasons;
}
