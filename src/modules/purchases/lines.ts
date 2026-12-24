import { parsePounds } from "../accounting/money";
import type { GstTreatment } from "../gst/contract";
import type { PurchaseLine } from "./repository";

/** A line as a reading provider reports it (AUT-1); amounts are the document's own decimal strings. */
export interface ReadLine {
  description?: string | null;
  quantity?: number | null;
  /** Amount before GST. */
  net: string | null;
  gst?: string | null;
  gstTreatment?: GstTreatment | null;
  /** 0 to 1. */
  confidence: number;
  /** Where on the page the line was read from. */
  place?: { page: number; box?: [number, number, number, number] };
}

/**
 * Rounding on a document is one penny a line at most. A bigger gap between the lines' GST and the
 * document's own GST is a reading problem, not rounding, and goes to the owner.
 */
const ROUNDING_PENCE_PER_LINE = 1;

export type LineCheck =
  | { status: "no_lines" }
  | { status: "ok" | "adjusted"; lines: PurchaseLine[] }
  | { status: "mismatch"; lines: PurchaseLine[]; differencePence: number };

function pence(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  try {
    const parsed = parsePounds(value);
    return Number.isSafeInteger(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/** The index of the largest net line, the first of equals. */
function largestLine(lines: readonly PurchaseLine[]): number {
  let largest = 0;
  lines.forEach((line, index) => { if (line.netPence > lines[largest].netPence) largest = index; });
  return largest;
}

/**
 * Turns read lines into stored lines and settles them against the document's totals. The document's GST
 * wins: a difference of a penny a line or less goes on the largest line, so the lines then add up to the
 * document. Anything bigger, or lines that do not add up to the document total, is a mismatch for the owner.
 * An unreadable line amount is a mismatch too; nothing is guessed. `subtotalProven` is the document's subtotal when its
 * reader proved every sum: only then may the lines pass it, by the discount the document prints.
 */
export function settleLines(read: readonly ReadLine[], document: { gst: string | null; total: string | null; subtotalProven?: string | null }): LineCheck {
  if (read.length === 0) return { status: "no_lines" };
  let unreadable = false;
  const lines: PurchaseLine[] = read.map((line, index) => {
    const net = pence(line.net);
    const gst = line.gst === null || line.gst === undefined ? 0 : pence(line.gst);
    if (net === null || gst === null) unreadable = true;
    return {
      lineNo: index + 1,
      description: line.description?.trim() ?? "",
      quantity: line.quantity ?? 1,
      netPence: net ?? 0,
      gstPence: gst ?? 0,
      gstTreatment: line.gstTreatment ?? null,
      headingId: null,
      confidence: line.confidence,
    };
  });
  if (unreadable) return { status: "mismatch", lines, differencePence: 0 };

  const documentGst = pence(document.gst);
  const documentTotal = pence(document.total);
  const discounted = withDiscount(lines, read, { gst: documentGst ?? 0, total: documentTotal, subtotal: pence(document.subtotalProven) });
  if (discounted) return { status: "ok", lines: discounted };
  let adjusted = false;
  if (documentGst !== null) {
    const difference = documentGst - lines.reduce((sum, line) => sum + line.gstPence, 0);
    if (difference !== 0) {
      if (Math.abs(difference) > ROUNDING_PENCE_PER_LINE * lines.length) return { status: "mismatch", lines, differencePence: difference };
      lines[largestLine(lines)].gstPence += difference;
      adjusted = true;
    }
  }
  if (documentTotal !== null) {
    const difference = documentTotal - lines.reduce((sum, line) => sum + line.netPence + line.gstPence, 0);
    if (difference !== 0) return { status: "mismatch", lines, differencePence: difference };
  }
  return { status: adjusted ? "adjusted" : "ok", lines };
}

const DISCOUNT_WORDS = /\b(?:discount|rebate|descuento|dto|remise|rabais|desconto)\b/i;

/**
 * The lines with the document's discount as one more, taken off, when lines - discount = subtotal and subtotal + GST =
 * total, to the penny; null when it is no such document. A line that is itself a discount has already been counted. The
 * GST is what the lines print or, when none prints any, the document's, shared out by their amounts.
 */
function withDiscount(lines: readonly PurchaseLine[], read: readonly ReadLine[], document: { gst: number; total: number | null; subtotal: number | null }): PurchaseLine[] | null {
  if (document.subtotal === null || document.subtotal <= 0 || document.total === null || document.subtotal + document.gst !== document.total) return null;
  const { gst, subtotal } = document;
  const net = lines.reduce((sum, line) => sum + line.netPence, 0);
  if (net <= subtotal || lines.some((line) => line.netPence <= 0 || DISCOUNT_WORDS.test(line.description))) return null;
  const printsGst = read.some((line) => pence(line.gst) !== null);
  if (printsGst && lines.reduce((sum, line) => sum + line.gstPence, 0) !== gst) return null;
  let netSoFar = 0;
  let gstSoFar = 0;
  const shared = lines.map((line) => {
    if (printsGst) return line;
    netSoFar += line.netPence;
    const gstPence = Math.round((gst * netSoFar) / net) - gstSoFar;
    gstSoFar += gstPence;
    return { ...line, gstPence };
  });
  return [...shared, {
    lineNo: lines.length + 1, description: "Discount", quantity: 1, netPence: subtotal - net, gstPence: 0, gstTreatment: null, headingId: null,
    confidence: lines[0].confidence,
  }];
}

/** True when stored lines no longer add up to the invoice total; an invoice without lines never mismatches. */
export function linesDifferFromTotal(lines: readonly PurchaseLine[], total: string | null): boolean {
  if (lines.length === 0) return false;
  const totalPence = pence(total);
  if (totalPence === null) return true;
  return lines.reduce((sum, line) => sum + line.netPence + line.gstPence, 0) !== totalPence;
}
