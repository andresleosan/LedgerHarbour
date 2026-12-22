import type { InvoiceReading } from "../contract.ts";
import { imageHalves } from "../documents/image.ts";
import { LlmError } from "../types.ts";
import type { StatementPart } from "./balances.ts";
import {
  amountsInOrder,
  detectDecimalMark,
  inEvidence,
  pageEvidence,
  parseAmount,
  parseDate,
  type DecimalMark,
  type PageEvidence,
} from "./evidence.ts";

// An independent look at a photo or a scan. The two readings of the vision
// model share its mistakes (measured: a date and a GST number misread twice
// alike), so their agreement proves little. Another model, trained apart, only
// copies the text it sees; every value of the reading has to be found in that
// text. It never fills, changes or replaces a value: it confirms, or the
// document is left for a person.

export interface IndependentReader {
  /** The text printed on the page, in rows. Throws when it cannot be read whole. */
  readText(image: Uint8Array, signal?: AbortSignal): Promise<string>;
}

/** Letters and digits only, upper case, without accents: what a name has to share with the page. */
const letters = (value: string) =>
  value.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^\p{L}\p{N}]+/gu, "");
/** Whether a name is printed in the text, by its letters and digits. */
export const namePrinted = (text: string, name: string) => letters(text).includes(letters(name));
/**
 * The same, as whole words: «BP» is not printed in "SUBPOENA", nor «EE» in "FEE". For a name that decides something on its own.
 * Its words may be split or joined by anything but letters and digits ("J.E.C.", "JEC"), rows included.
 */
export function nameInWords(text: string, name: string): boolean {
  const wanted = letters(name);
  if (!wanted) return false;
  const words = text.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return words.some((_, from) => {
    let joined = "";
    for (let at = from; at < words.length && joined.length < wanted.length; at++) joined += words[at];
    return joined === wanted;
  });
}
const filled = (value: string | null | undefined): value is string => !!value?.trim();

/**
 * The text as evidence. This reader writes tables with spaces, tabs, "|" or
 * HTML cells: all are cell breaks here.
 */
export function rowsOf(text: string) {
  return text
    .replace(/<\/tr>/gi, "\n")
    .replace(/<[^>]{1,80}>|[|\t]/g, "   ")
    .split("\n")
    .filter((row) => row.trim());
}

/**
 * What `check` does not find in the page's independent text. When something is
 * missing, the page is read again in two and looked at too: on a whole page
 * that model sometimes leaves out a block (measured: the number and the dates,
 * at the top right, of 3 clean invoices of 23). An invoice is cut into its
 * sides, a statement into its top and bottom, which is what found most
 * (measured). A page that model cannot read throws.
 */
export async function lookIndependently<T>(
  reader: IndependentReader,
  image: Uint8Array,
  check: (text: string) => T[],
  paper: "invoice" | "statement",
  signal?: AbortSignal,
): Promise<{ missing: T[]; text: string }> {
  const text = await reader.readText(image, signal).catch((error: unknown) => {
    signal?.throwIfAborted();
    // Cut short, it is repeating itself: the halves may still be readable.
    if (error instanceof LlmError && error.reason === "cut_off") return null;
    throw error;
  });
  const first = text === null ? null : check(text);
  if (text !== null && !first!.length) return { missing: [], text };
  const parts = await imageHalves(image, paper === "statement" ? "rows" : "sides");
  if (!parts) {
    if (text === null) throw new LlmError("cut_off");
    return { missing: first!, text };
  }
  // A half may be blank paper, which that model answers with nothing: what it does not read confirms nothing.
  const read: string[] = [];
  const readPart = (part: Uint8Array) =>
    reader.readText(part, signal).catch((error: unknown) => {
      signal?.throwIfAborted();
      return error instanceof LlmError && error.reason === "cut_off" ? null : "";
    });
  for (const part of parts) {
    const words = await readPart(part);
    // The right side of a short invoice is mostly blank and makes it repeat itself; its upper part holds the number and
    // the dates (measured: every clean photo of one line).
    const upper = words === null && paper === "invoice" ? (await imageHalves(part, "rows"))?.[0] : undefined;
    read.push(words ?? (upper ? await readPart(upper) : null) ?? "");
  }
  if (text === null && !read.join("").trim()) throw new LlmError("cut_off");
  const halves = read.join("\n");
  const again = check(halves);
  // A field may be found in either look; the order of a statement's rows and amounts stands or falls within one.
  const missing =
    first === null ? again : paper === "invoice" ? first.filter((item) => again.includes(item)) : again.length < first.length ? again : first;
  return { missing, text: text === null ? halves : text + "\n" + halves };
}

/**
 * Whether every value of an invoice page is in the independent text: names and
 * descriptions by their letters and digits, dates, numbers and amounts as in a
 * PDF's text layer. Returns the fields that are not (named as in the contract's warnings).
 */
export function invoiceNotFound(
  text: string,
  reading: Pick<InvoiceReading, "supplierGstNumber"> & { fields: Partial<InvoiceReading["fields"]> },
  lines: { index: number; line: InvoiceReading["lines"][number] }[],
  mark: DecimalMark,
): string[] {
  const rows = rowsOf(text);
  const evidence = pageEvidence(rows.join("\n"), mark);
  const all = letters(rows.join(""));
  const out: string[] = [];
  const need = (field: string, ok: boolean) => void (ok || out.push(field));
  const f = reading.fields;
  if (filled(f.supplier)) need("supplier", all.includes(letters(f.supplier)));
  if (filled(f.invoiceNumber)) need("invoiceNumber", inEvidence(evidence, "identifier", f.invoiceNumber));
  if (filled(reading.supplierGstNumber))
    need("supplierGstNumber", inEvidence(evidence, "identifier", reading.supplierGstNumber));
  for (const key of ["invoiceDate", "dueDate"] as const)
    if (filled(f[key])) need(key, inEvidence(evidence, "date", f[key]));
  for (const key of ["subtotal", "taxAmount", "total"] as const)
    if (filled(f[key])) need(key, inEvidence(evidence, "amount", f[key]));
  for (const { index, line } of lines) {
    if (filled(line.description)) need(`lines[${index}].description`, all.includes(letters(line.description)));
    for (const key of ["net", "gst"] as const)
      if (filled(line[key])) need(`lines[${index}].${key}`, inEvidence(evidence, "amount", line[key]));
  }
  return out;
}

/** Rows a movement may take: its description often wraps, never over more than three. */
const MAX_WRAP = 3;
const words = (text: string) => text.split(/\s+/).map(letters).filter(Boolean);
/** Whether the words appear in `among` in that order (other words may stand between them). */
function inOrder<T>(wanted: T[], among: T[]) {
  let at = 0;
  for (const item of among) if (at < wanted.length && item === wanted[at]) at++;
  return at === wanted.length;
}

/**
 * Whether every value of a statement page is in the text. A page full of dates
 * and amounts holds nearly any of them somewhere, so being on it is not enough:
 * - a movement's date and description have to be in the same row, movement after
 *   movement; the description may go on in the next rows until one with a date;
 *   a row without a date takes the last one printed above it;
 * - the amounts, and the balances, have to be printed in the order of the
 *   movements. They may stand apart from their rows: on a tilted photo a whole
 *   column comes out below or one row off (measured), and what puts each amount
 *   on its row are the balances, which tie or are flagged elsewhere.
 * Returns the indexes of the movements that are not, and null for a balance,
 * the account number, the period, the bank's name or the order of the amounts.
 */
export function statementNotFound(
  text: string,
  page: StatementPart["pages"][number],
  header: Partial<Pick<StatementPart, "bankName" | "accountNumber" | "periodStart" | "periodEnd">>,
  mark: DecimalMark = detectDecimalMark(text),
): (number | null)[] {
  const rows = rowsOf(text);
  const whole = pageEvidence(rows.join("\n"), mark);
  const out: (number | null)[] = [];
  const head: [string | undefined, "identifier" | "date" | "amount"][] = [
    [header.accountNumber, "identifier"],
    [header.periodStart, "date"],
    [header.periodEnd, "date"],
    [page.openingBalance, "amount"],
    [page.closingBalance, "amount"],
  ];
  const printed = amountsInOrder(rows.join("\n"), mark);
  const abs = (value: string) => {
    const pence = parseAmount(value, mark);
    return pence === null ? -1n : pence < 0n ? -pence : pence;
  };
  const column = (key: "amount" | "balance") => page.lines.map((l) => l[key]).filter(filled).map(abs);
  if (
    head.some(([value, kind]) => filled(value) && !inEvidence(whole, kind, value)) ||
    (filled(header.bankName) && !namePrinted(rows.join(""), header.bankName)) ||
    !inOrder(column("amount"), printed) ||
    !inOrder(column("balance"), printed)
  )
    out.push(null);
  // A row printed without its year proves the day; the year has to be printed somewhere on the page.
  const years = new Set([...whole.dates].map((date) => date.slice(0, 4)));
  const yearPrinted = (value: string) => {
    const full = parseDate(value);
    return !full || !years.size || years.has(full.slice(0, 4));
  };
  let dates: PageEvidence | null = null;
  const known = rows.map((row) => {
    const evidence = pageEvidence(row, mark);
    const dated = evidence.dates.size + evidence.monthDays.size > 0;
    if (dated) dates = evidence;
    return { dated, dates: dates as PageEvidence | null, words: words(row) };
  });
  let from = 0;
  page.lines.forEach((line, i) => {
    const wanted = words(line.description);
    const at = known.findIndex((row, r) => {
      if (r < from || (filled(line.date) && !(row.dates && inEvidence(row.dates, "date", line.date) && yearPrinted(line.date)))) return false;
      if (!wanted.length) return true;
      if (!row.words.includes(wanted[0])) return false;
      const found = [...row.words];
      for (let next = r + 1; next < known.length && next < r + MAX_WRAP && !known[next].dated; next++)
        found.push(...known[next].words);
      return inOrder(wanted, found);
    });
    if (at < 0) out.push(i);
    else from = at + 1;
  });
  return out;
}
