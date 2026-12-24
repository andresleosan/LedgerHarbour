import type { InvoiceReading } from "../contract.ts";
import { normaliseIdentifier, parseAmount, parseDate, type DecimalMark } from "./evidence.ts";

// What the printed text of an invoice says by itself, read by code: whether there is more than one invoice in the file,
// and the discount taken off the lines. Rows are lines; cells are three spaces apart.

const cellsOf = (row: string) => row.split(/ {3,}/).map((cell) => cell.trim().replace(/\s+/g, " ")).filter(Boolean);

const NUMBER_LABEL = /^(?:(?:tax|vat|gst|sales) )*(?:invoice|factura|facture|fatura)( ?(?:number|num|no|nr|n\.?[ºo°]|ref|reference|#))?[ .:#º°]*/i;
const NUMBER = /^#?(?=[a-z0-9/._-]*\d)[a-z0-9][a-z0-9/._-]*$/i;
/**
 * The different invoice numbers printed beside their label. "Invoice No." says it is a number; after a bare "INVOICE" it
 * may be whatever is printed beside the title, so that only counts when no label says more.
 */
export function invoiceNumbersPrinted(rows: string[]): string[] {
  const named = new Set<string>();
  const titled = new Set<string>();
  for (const row of rows) {
    const cells = cellsOf(row);
    cells.forEach((cell, i) => {
      const [label, says] = NUMBER_LABEL.exec(cell) ?? [];
      if (!label) return;
      // The value goes on after its label, or is the next cell.
      const value = cell.slice(label.length).trim() || cells[i + 1] || "";
      if (NUMBER.test(value) && parseDate(value) === null && !/^\d+[.,]\d{2}$/.test(value)) (says ? named : titled).add(normaliseIdentifier(value));
    });
  }
  return [...(named.size ? named : titled)];
}

type Head = Pick<InvoiceReading["fields"], "invoiceNumber" | "total">;
/** Whether these are the heads of different invoices: another number and another total to pay, both read. */
export function differentInvoices(heads: Head[], mark: DecimalMark): boolean {
  const whole = heads.flatMap(({ invoiceNumber, total }) => {
    const amount = total?.trim() ? parseAmount(total, mark) : null;
    return invoiceNumber?.trim() && amount !== null ? [{ number: normaliseIdentifier(invoiceNumber), amount }] : [];
  });
  return whole.some((a) => whole.some((b) => a.number !== b.number && a.amount !== b.amount));
}

const DISCOUNT = /\b(?:discount|rebate|descuento|dto|remise|rabais|desconto)\b/i;
/** Words of a discount that is offered for later, not taken off. */
const OFFERED = /\b(?:if|when|within|before|early|prompt|next|si|antes)\b/i;
/** The amounts printed on rows that say they are a discount, without sign. */
export function discountsPrinted(rows: string[], mark: DecimalMark): bigint[] {
  return rows.flatMap((row) => {
    const cells = cellsOf(row);
    const at = cells.findIndex((cell) => DISCOUNT.test(cell));
    if (at < 0 || OFFERED.test(row)) return [];
    // "Discount 10%   -24.05": the amount is the last cell; a percentage is none.
    const own = /(\(?[-\u2212]? ?[£$€]? ?[\d.,' ]*\d[.,]\d{2}\)?)$/.exec(cells.at(-1)!)?.[1];
    const amount = own ? parseAmount(own, mark) : null;
    return amount ? [amount < 0n ? -amount : amount] : [];
  });
}
