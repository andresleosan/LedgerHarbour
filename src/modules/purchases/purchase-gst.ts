import { formatPence, parsePounds } from "../accounting/money";
import { splitGst } from "../gst/contract";
import type { ProfileAt } from "../profile/contract";
import { penceRuleAt } from "../rules/rules";
import type { InvoiceCodingLine } from "../invoices/invoice-coding-repository";
import { linesDifferFromTotal } from "./lines";
import type { PurchaseLine } from "./repository";

export type ReviewReason = "lines_total_mismatch" | "gst_treatment_missing" | "supplier_gst_number_missing";

function penceOf(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  try {
    const parsed = parsePounds(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Gives every coding line that has a treatment its GST. A line the owner (or the document) already gave
 * a GST amount keeps it; otherwise the amount comes from `splitGst`, which is nil when the business was
 * not registered on the invoice date (GST-11). When the document states its GST and every standard-rated
 * amount was computed, the document's figure wins: a penny a line or less goes on the largest line.
 */
export async function fillCodingGst(
  lines: readonly InvoiceCodingLine[],
  context: { profile: ProfileAt; date: string | null; taxAmount: string | null },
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
  const everyStandardComputed = result.every((line, index) => line.gstTreatment !== "standard" || computed.includes(index));
  if (context.profile.gst.registered && documentGst !== null && computed.length > 0 && everyStandardComputed) {
    const difference = documentGst - computed.reduce((sum, index) => sum + parsePounds(result[index].gstAmount!), 0);
    if (difference !== 0 && Math.abs(difference) <= computed.length) {
      const target = computed.reduce((best, index) => (parsePounds(result[index].amount) > parsePounds(result[best].amount) ? index : best), computed[0]);
      result[target].gstAmount = formatPence(parsePounds(result[target].gstAmount!) + difference);
    }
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
  invoice: { total: string | null; invoiceDate: string | null; supplierGstNumber?: string | null };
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
  const claimsInputGst = codings.some((coding) => coding.gstTreatment === "standard" && (penceOf(coding.gstAmount) ?? 0) > 0);
  if (claimsInputGst && !invoice.supplierGstNumber?.trim()) {
    const totalPence = penceOf(invoice.total);
    const limit = await penceRuleAt("gst.simplified_invoice_limit", invoice.invoiceDate);
    // A simplified retail receipt within the limit needs no supplier GST number.
    if (totalPence === null || totalPence > limit) reasons.push("supplier_gst_number_missing");
  }
  return reasons;
}
