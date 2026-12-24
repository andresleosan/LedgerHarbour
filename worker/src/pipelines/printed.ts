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
  return [...new Set(pages.flatMap((rows) => numbersOfPage(rows)))];
}
/** Whether the only number printed with its own label ("Invoice No") is another one: both readers may copy the order's alike. */
export function numberDenied(pages: PrintedRow[][], read: string | null): boolean {
  const labelled = new Set(pages.flatMap((rows) => numbersOfPage(rows, true)));
  return labelled.size === 1 && !labelled.has(normaliseIdentifier(read ?? "").replace(/^0+(?=\d)/, ""));
}
function numbersOfPage(rows: PrintedRow[], onlySure = false): string[] {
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
  return [...(sure.size || onlySure ? sure : near)];
}

/** A date said to be the invoice's own. "Date" alone may head the column of the lines. */
const DATE_LABEL =
  /^(?:(?:(?:tax|vat|gst|sales) )*(?:invoice|bill|document) date|date (?:of (?:issue|invoice|the invoice)|issued|d['’][ée]mission|de (?:la )?facture)|tax point(?: date)?|issue date|fecha (?:de (?:la )?)?(?:factura|emisi[oó]n)|data (?:da fatura|de emiss[aã]o))(?![a-z])[ .:]*/i;
/** Whether the only date printed as the invoice's own is another one: both readers may copy the due date alike. */
export function dateDenied(pages: PrintedRow[][], read: string | null): boolean {
  const labelled = new Set(
    pages.flatMap((rows) =>
      rows.flatMap((row, r) =>
        row.flatMap((cell, c) => {
          const text = cell.text.trim().replace(/\s+/g, " ");
          const label = DATE_LABEL.exec(text)?.[0];
          if (label === undefined) return [];
          const own = text.slice(label.length);
          const date = own ? parseDate(own) : (parseDate(row[c + 1]?.text.trim() ?? "") ?? parseDate(under(rows, r, c) ?? ""));
          return date ? [date] : [];
        }),
      ),
    ),
  );
  const day = read?.trim() ? parseDate(read) : null;
  return labelled.size === 1 && (day === null || !labelled.has(day));
}

const CUSTOMER_LABEL = /^(?:(?:bill(?:ed)?|invoiced?|sold|deliver(?:ed)?|ship(?:ped)?|charge) to|customer(?: name)?|client|cliente|facturar a|factur[ée]e? [àa]|livr[ée] [àa]|entregar a)(?![a-z])[ .:]*/i;
const lettersOf = (text: string) => text.normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "").toUpperCase();
/** Whether the supplier read is the name printed as the customer's, and nowhere else on the paper. */
export function supplierIsCustomer(pages: PrintedRow[][], supplier: string | null): boolean {
  const name = lettersOf(supplier ?? "");
  if (name.length < 4) return false;
  let customer = false;
  let elsewhere = false;
  for (const rows of pages) {
    const theirs = new Set<string>();
    rows.forEach((row, r) =>
      row.forEach((cell, c) => {
        const text = cell.text.trim();
        const label = CUSTOMER_LABEL.exec(text)?.[0];
        if (label === undefined) return;
        for (const value of text.length > label.length ? [text] : [row[c + 1]?.text, under(rows, r, c)]) if (value) theirs.add(value.trim());
      }),
    );
    for (const row of rows)
      for (const cell of row) {
        if (!lettersOf(cell.text).includes(name)) continue;
        if (theirs.has(cell.text.trim())) customer = true;
        else elsewhere = true;
      }
  }
  return customer && !elsewhere;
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

/** "Page 1 of 3", "1 / 3" under "Page", "Sheet 2 of 2". */
const PAGE_COUNT = /^(?:(?:page|sheet|p[áa]gina|hoja|feuille|folha)[ :.]*)?(\d{1,2}) ?(?:of|\/|de|sur) ?(\d{1,2})$/i;
const PAGE_WORD = /^(?:page|sheet|p[áa]gina|hoja|feuille|folha)[ :.]*(?:no\.?)?$/i;
const GOES_ON = /\b(?:continued (?:overleaf|on (?:the )?next (?:page|sheet))|contin[úu]a en la (?:p[áa]gina )?siguiente|suite (?:page suivante|au verso))\b|^(?:total )?(?:carried (?:forward|over)|c\/fwd|suma y sigue|[àa] reporter)[ .:£]*$/i;
/** Whether the file lacks pages of this paper: it counts more than the `held`, or its `last` one goes on in another. */
export function pagesMissing(pages: PrintedRow[][], held: number, last: PrintedRow[] | undefined): boolean {
  const counted = pages.flatMap((rows) =>
    rows.flatMap((row, r) =>
      row.flatMap((cell, c) => {
        const text = cell.text.trim();
        const [, at, of] = PAGE_COUNT.exec(text) ?? [];
        // Bare figures ("1/3") only count when the word is beside or above them.
        const said = of && (/^\D/.test(text) || PAGE_WORD.test(row[c - 1]?.text.trim() ?? "") || rows[r - 1]?.some((head, i) => PAGE_WORD.test(head.text.trim()) && under(rows, r - 1, i) === text));
        return said && +at <= +of ? [+of] : [];
      }),
    ),
  );
  return Math.max(0, ...counted) > held || !!last?.some((row) => row.some((cell) => GOES_ON.test(cell.text.trim())));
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

const TAX = "(?:gst|g\\.s\\.t\\.|vat|v\\.a\\.t\\.|iva|tva|goods and services tax|sales tax)";
const RATE = "\\d{1,2}(?:[.,]\\d{1,2})? ?%";
/** "GST", "GST @ 5%", "Total VAT", "5% GST": the amount of its row, or of the cell under it, is the tax and nothing else. */
const TAX_LABEL = new RegExp(`^(?:(?:total|plus|add) )?(?:${RATE} )?${TAX}(?: (?:total|amount|content|element))?(?: ?[@(]?(?: ?at)? ?${RATE}\\)?)?[ .:£]*$`, "i");
/** The same said with other words, or inside a sentence: it is the tax only if the figures say so too. */
const TAX_NEAR = new RegExp(`(?<![a-z])${TAX}(?![a-z])`, "i");
const NET_LABEL =
  /^(?:sub-?\s?total|net|(?:total )?net(?: total| amount)?|total (?:net|before|excluding|excl?\.?|ht).*|(?:total )?goods(?: total| net)?|charges for this (?:period|bill)|base imponible|montant ht)[ .:£]*$/i;
const FIGURE = /(?<![\d.,])\(?[-\u2212]? ?[£$€]? ?(?:\d{1,3}(?:[.,']\d{3})+|\d+)[.,]\d{2}(?![\d%]|[.,]\d| ?%)\)?(?: ?[£$€])?/g;

export interface PrintedTax {
  /** As printed. */
  tax: string;
  /** The net amount, when its label is printed too. */
  net: string | null;
  /** Whether exact sums, or the rate printed beside it, say that it is the tax of this total. */
  proven: boolean;
}
/**
 * The tax an invoice prints, for a reading that has none: two models may both leave it out, and nothing else would tell
 * (a total whose lines include the tax adds up without it). Only amounts beside, under or in the words of a tax count. One
 * is proven when total less tax is printed as well, or it is what its printed rate makes of the total. Null when none is
 * printed, or when words that say less (a gross price "inc. GST") are all there is.
 */
export function taxPrinted(pages: PrintedRow[][], total: string | null, mark: DecimalMark): PrintedTax | null {
  const size = (amount: bigint) => (amount < 0n ? -amount : amount);
  const figures = (text: string) =>
    (text.match(FIGURE) ?? []).flatMap((found) => {
      const amount = parseAmount(found, mark);
      return amount ? [{ text: found.trim(), amount: size(amount) }] : [];
    });
  type Figure = ReturnType<typeof figures>[number];
  const beside: Figure[] = [];
  const below: Figure[] = [];
  const near: (Figure & { rate: number | null })[] = [];
  const nets: Figure[] = [];
  const printed = new Set<bigint>();
  for (const rows of pages)
    rows.forEach((row, r) => {
      const cells = row.map((cell) => cell.text.trim().replace(/\s+/g, " "));
      cells.forEach((text, c) => {
        for (const { amount } of figures(text)) printed.add(amount);
        const [tax, net] = [TAX_LABEL.test(text), NET_LABEL.test(text)];
        if (!tax && !net) return;
        const after = cells.slice(c + 1).flatMap(figures);
        // Over several amounts it may be the heading of a column of the lines: that only counts with the figures on its side.
        const lower = after.length ? undefined : figures(under(rows, r, c) ?? "")[0];
        if (net) nets.push(...(after.length === 1 ? after : lower ? [lower] : []));
        else if (after.length === 1) beside.push(after[0]);
        else if (lower) below.push(lower);
      });
      const text = cells.join(" ");
      if (!TAX_NEAR.test(text)) return;
      const rate = new RegExp(RATE).exec(text)?.[0].replace(/ ?%/, "").replace(",", ".");
      for (const cell of cells) for (const found of figures(cell)) near.push({ ...found, rate: rate ? Number(rate) : null });
    });
  const whole = size((total?.trim() ? parseAmount(total, mark) : null) ?? 0n);
  if (!whole) return beside.length ? { tax: beside[0].text, net: null, proven: false } : null;
  const fits = ({ amount }: Figure) => amount * 2n < whole;
  const netOf = ({ amount }: Figure) => nets.find((net) => net.amount === whole - amount)?.text ?? null;
  const madeBy = (tax: Figure, rate: number | null) => !!rate && Math.abs(Number(tax.amount) - (Number(whole) * rate) / (100 + rate)) <= 1;
  const proven = [...beside, ...below].find((tax) => fits(tax) && printed.has(whole - tax.amount)) ?? near.find((tax) => fits(tax) && (netOf(tax) !== null || madeBy(tax, tax.rate)));
  if (proven) return { tax: proven.text, net: netOf(proven), proven: true };
  const said = beside.find(fits);
  return said ? { tax: said.text, net: null, proven: false } : null;
}
