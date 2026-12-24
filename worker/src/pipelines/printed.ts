import type { InvoiceReading } from "../contract.ts";
import { normaliseIdentifier, parseAmount, parseDate, type DecimalMark } from "./evidence.ts";

// What the printed text of an invoice says by itself, read by code: whether there is more than one invoice in the file,
// and the discount taken off the lines.

export interface PrintedCell {
  text: string;
  /** Where it sits across the page, when the PDF says it. */
  x?: number;
  right?: number;
}
export type PrintedRow = PrintedCell[];
const cellsOf = (row: string) => row.split(/ {3,}/).map((cell) => cell.trim().replace(/\s+/g, " ")).filter(Boolean);
/** The rows of a text whose cells are three spaces apart. */
export const printedRows = (rows: string[]): PrintedRow[] => rows.map((row) => cellsOf(row).map((text) => ({ text })));
/** The rows of a PDF, placed; a cell written in one go with wide gaps is several. */
export const placedRows = (rows: { cells: PrintedCell[] }[]): PrintedRow[] =>
  rows.map(({ cells }) =>
    cells.flatMap((cell) => {
      const parts = cellsOf(cell.text);
      return parts.length > 1 ? parts.map((text) => ({ text })) : [cell];
    }),
  );

// "Invoice No.", "Inv No", "Bill No", "Document No", "Factura n.º", "Nº de factura": what follows is a number.
const PAPER = "(?:invoice|inv\\.?|bill|factura|facture|fatura)";
const COUNT = "(?:numbers?|numbered|num\\.?|n[úu]m\\.?|n[úu]mero|num[ée]ro|nos?\\.?|nr\\.?|n\\.?\\s?[ºo°]\\.?|#)";
const NUMBER_LABEL = new RegExp(`^(?:(?:tax|vat|gst|sales|our) )*(?:(?:${PAPER}|document|documento) ?${COUNT}|${COUNT} ?(?:(?:de|da|of) )?(?:la )?${PAPER})(?![a-z])[ .:#º°]*`, "i");
// "Invoice Ref" may be of the order, and what is printed beside the title "INVOICE" may be anything.
const REFERENCE_LABEL = new RegExp(`^(?:(?:tax|vat|gst|sales|our) )*${PAPER} ?(?:ref\\.?|reference|id|code)(?![a-z])[ .:#º°]*`, "i");
const TITLE = /^(?:(?:tax|vat|gst|sales) )*(?:invoice|bill|factura|facture|fatura)(?![a-z])[ .:#º°]*/i;
const NUMBER = /^#?(?=[a-z0-9/._-]*\d)[a-z0-9][a-z0-9/._-]*$/i;
/** "Invoice 1/2" counts sheets and "Invoice 2026" says the year. */
const NOT_IN_TITLE = /^(?:\d{1,2}\/\d{1,2}|(?:19|20)\d\d)$/;
const numberIn = (text: string | undefined) =>
  text && NUMBER.test(text) && parseDate(text) === null && !/^\d+[.,]\d{2}$/.test(text) ? normaliseIdentifier(text).replace(/^0+(?=\d)/, "") : null;

/** The cell printed under a heading: over the same stretch of the page or, without positions, in the same place of a row as long. */
function under(rows: PrintedRow[], r: number, c: number): string | undefined {
  const head = rows[r][c];
  const below = rows[r + 1];
  if (!below) return undefined;
  if (head.x !== undefined && head.right !== undefined)
    return below.find((cell) => cell.x !== undefined && cell.x < head.right! && cell.right! > head.x!)?.text.trim();
  return below.length === rows[r].length ? below[c].text : undefined;
}

/**
 * The different invoice numbers printed with their label (beside it or, in a table, under it), page by page. What is only
 * near a label that says less counts in a page where nothing says more: one file may hold a paper of each kind.
 */
export function invoiceNumbersPrinted(pages: PrintedRow[][]): string[] {
  return [...new Set(pages.flatMap(numbersOfPage))];
}
function numbersOfPage(rows: PrintedRow[]): string[] {
  const sure = new Set<string>();
  const near = new Set<string>();
  rows.forEach((row, r) =>
    row.forEach((cell, c) => {
      const text = cell.text.trim().replace(/\s+/g, " ");
      const beside = (label: string) => {
        const own = text.slice(label.length).trim();
        return own ? numberIn(own) : (numberIn(row[c + 1]?.text.trim()) ?? numberIn(under(rows, r, c)));
      };
      const label = NUMBER_LABEL.exec(text)?.[0];
      const reference = label ? undefined : REFERENCE_LABEL.exec(text)?.[0];
      if (label || reference) {
        const number = beside((label ?? reference)!);
        if (number) (label ? sure : near).add(number);
        return;
      }
      const title = TITLE.exec(text)?.[0];
      if (!title) return;
      const own = text.slice(title.length).trim();
      const number = numberIn(own || row[c + 1]?.text.trim());
      if (number && !NOT_IN_TITLE.test(own || row[c + 1].text.trim())) (own ? sure : near).add(number);
    }),
  );
  return [...(sure.size ? sure : near)];
}

const TOTAL_LABEL = /^(?:(?:invoice|grand|bill) )?total(?: (?:due|to pay|payable|amount|gbp|a pagar|factura|ttc|(?:inc|incl|including)\.?(?: (?:gst|vat|tax))?))?(?: ?\(?(?:£|gbp)\)?)?[ .:]*$|^(?:amount|balance) (?:due|payable)[ .:]*$/i;
/**
 * Two pages that each close with a total of their own, with no amount in common, and that do not repeat an invoice number:
 * two papers, whatever the reader made of them.
 */
export function totalsOfSeveral(pages: PrintedRow[][], mark: DecimalMark): boolean {
  const closed = pages.flatMap((rows) => {
    const totals = new Set(
      rows.flatMap((row) => {
        const amount = row.slice(0, -1).some((cell) => TOTAL_LABEL.test(cell.text.trim())) ? parseAmount(row.at(-1)!.text.trim(), mark) : null;
        return amount ? [amount] : [];
      }),
    );
    return totals.size ? [{ totals, numbers: numbersOfPage(rows) }] : [];
  });
  return closed.some((a, i) =>
    closed.slice(i + 1).some((b) => ![...a.totals].some((total) => b.totals.has(total)) && !a.numbers.some((number) => b.numbers.includes(number))),
  );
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
/** Words of a discount that is offered for later, or that the prices already have. */
const OFFERED = /\b(?:if|when|within|before|early|prompt|next|si|antes|already|included|incluido|saved?)\b/i;
/**
 * What the paper may have taken off its lines, without sign: each amount printed on a row that says it is a discount, or
 * all of them. One printed twice, or that adds up the others ("Total discount"), is taken off once.
 */
export function discountsPrinted(rows: string[], mark: DecimalMark): bigint[] {
  const each = [...new Set(discountRows(rows, mark))];
  const all = each.reduce((a, b) => a + b, 0n);
  return each.length > 1 && !each.some((amount) => amount * 2n === all) ? [...each, all] : each;
}
function discountRows(rows: string[], mark: DecimalMark): bigint[] {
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
