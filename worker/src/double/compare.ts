import type { InvoiceReading, InvoiceWarning } from "../contract.ts";
import { currencyCode, currencyDenied, dateForTheApp, inEvidence, normaliseIdentifier, pageEvidence, parseAmount, parseDate, sameCurrency, sameValue, type DecimalMark, type ValueKind } from "../pipelines/evidence.ts";
import { nameInWords } from "../pipelines/independent.ts";
import { taxPrinted, type PrintedRow } from "../pipelines/printed.ts";
import {
  FIELD_KIND,
  invoiceSumsChecked,
  invoiceSumWarnings,
  LINE_KIND,
  lineField,
  MAX_INVOICE_LINES,
  TOTAL_FIELDS,
  type Block,
  type FieldKey,
  type InvoiceCopy,
} from "../pipelines/read.ts";

// Two readings of one invoice by different models (and a third from outside) put side by side: every value keeps who
// read it, and where they differ only proof decides: what is printed, exact sums, possible dates, or most of the readers
// that really looked with their own eyes. A model that says the same twice proves nothing.

type Line = InvoiceReading["lines"][number];
type LineKey = keyof typeof LINE_KIND;
type Key = FieldKey | LineKey;
type Value = string | number | null;

/** One reading and who made it. */
export interface Voice {
  /** Its number among the readers, as in the contract. */
  reader: number;
  copy: InvoiceCopy;
  /** Whose eyes saw the paper: an answer from outside about a photo saw it through the model that copied its text. */
  eyes(block: Block | undefined): string;
}
interface Option {
  value: Value;
  block: Block | undefined;
  readers: number[];
  eyes: Set<string>;
}
export interface Cell {
  key: Key;
  kind: ValueKind;
  options: Option[];
  /** The option kept: the proven one or, until then, the likeliest. */
  chosen: number;
  settled: boolean;
}
interface Row {
  cells: Record<LineKey, Cell>;
  /** The line of each reader (by its number) that is in this row. */
  from: Map<number, { line: Line; block: Block }>;
  /** Only one pair of eyes saw this line. */
  doubtful: boolean;
}
export interface Merged {
  header: Record<FieldKey, Cell>;
  rows: Row[];
  mark: DecimalMark;
}

const LINE_KEYS = Object.keys(LINE_KIND) as LineKey[];
const HEADER_KEYS = Object.keys(FIELD_KIND) as FieldKey[];
/** Without these the invoice cannot be entered: they are asked again before the rest. */
export const ESSENTIAL: readonly Key[] = ["supplier", "invoiceDate", "total"];

const blank = (value: Value | undefined) => value === null || value === undefined || !String(value).trim();
const letters = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/[^\p{L}\p{N}]+/gu, "");
const digits = (value: string) => value.replace(/\D+/g, "");

/** Whether two readings of one field say the same. What means the same in the books is the same: no tax and a tax of nothing, no quantity and one. */
export function same(key: Key, a: Value, b: Value, mark: DecimalMark): boolean {
  const kind = key in FIELD_KIND ? FIELD_KIND[key as FieldKey] : LINE_KIND[key as LineKey];
  if (key === "taxAmount" || key === "gst") {
    const none = (v: Value) => blank(v) || parseAmount(String(v), mark) === 0n;
    if (none(a) && none(b)) return true;
  }
  if (key === "quantity") return Number(a ?? 1) === Number(b ?? 1);
  if (blank(a) || blank(b)) return blank(a) && blank(b);
  const [x, y] = [String(a), String(b)];
  if (key === "currencyReference") return sameCurrency(x, y);
  if (key === "supplierGstNumber") {
    const bare = (v: string) => normaliseIdentifier(v).replace(/^[A-Z]{2}(?=\d)/, "");
    return bare(x) === bare(y);
  }
  return sameValue(kind, x, y, mark) || (kind === "text" && !!letters(x) && letters(x) === letters(y));
}

/** The option most eyes saw, then one that is printed at all, then the main reader's (see readBoth: always the same one). */
function likeliest(options: Option[]) {
  const rank = (o: Option) => o.eyes.size * 2 + (blank(o.value) ? 0 : 1);
  return options.reduce((best, option, i) => (rank(option) > rank(options[best]) ? i : best), 0);
}
function cellOf(key: Key, votes: { value: Value; block: Block | undefined; voice: Voice }[], mark: DecimalMark): Cell {
  const options: Option[] = [];
  for (const { value, block, voice } of votes) {
    const own = blank(value) ? null : value;
    const seen = options.find((o) => same(key, o.value, own, mark));
    const eyes = voice.eyes(block);
    if (seen) {
      // "$" says less than the code another one read.
      if (key === "currencyReference" && seen.value === "$") seen.value = own;
      seen.readers.push(voice.reader);
      seen.eyes.add(eyes);
    } else options.push({ value: own, block, readers: [voice.reader], eyes: new Set([eyes]) });
  }
  const kind = key in FIELD_KIND ? FIELD_KIND[key as FieldKey] : LINE_KIND[key as LineKey];
  return { key, kind, options, chosen: likeliest(options), settled: options.length < 2 };
}

// ----------------------------------------------------------------- pairing

/** For each line of A its line in B, as far as code can tell: the same words, or an amount that only those two have. */
export function pairLines(a: Line[], b: Line[], mark: DecimalMark): (number | null)[] {
  const to: (number | null)[] = a.map(() => null);
  const words = (x: Line, y: Line) => !blank(x.description) && same("description", x.description, y.description, mark);
  const net = (x: Line, y: Line) => !blank(x.net) && same("net", x.net, y.net, mark);
  const pass = (test: (x: Line, y: Line) => boolean, only: boolean) =>
    a.forEach((line, i) => {
      if (to[i] !== null) return;
      const free = b.flatMap((other, j) => (!to.includes(j) && test(line, other) ? [j] : []));
      if (!free.length) return;
      if (only && (free.length > 1 || a.some((other, k) => k !== i && to[k] === null && test(other, b[free[0]])))) return;
      to[i] = free[0];
    });
  pass((x, y) => words(x, y) && net(x, y), false);
  pass(words, true);
  pass(net, true);
  return to;
}
/** Lists of the same length whose last lines nothing else pairs are the same lines, in order. */
export function pairInOrder(to: (number | null)[], count: number) {
  if (to.length !== count) return;
  const free = Array.from({ length: count }, (_, j) => j).filter((j) => !to.includes(j));
  to.forEach((j, i) => {
    if (j === null) to[i] = free.shift()!;
  });
}

/** The readings side by side. `pairs` are the lines of the second voice that go with each line of the first. */
export function mergeReadings(voices: [Voice, Voice, ...Voice[]], pairs: (number | null)[], mark: DecimalMark): Merged {
  const header = Object.fromEntries(
    HEADER_KEYS.map((key) => [
      key,
      cellOf(
        key,
        voices.map((voice) => ({
          value: key === "supplierGstNumber" ? voice.copy.supplierGstNumber : voice.copy.fields[key],
          block: voice.copy.source[key],
          voice,
        })),
        mark,
      ),
    ]),
  ) as Merged["header"];
  const [a, b, ...others] = voices;
  const from: Row["from"][] = a.copy.lines.map((line) => new Map([[a.reader, line]]));
  const rowOfB: Row["from"][] = [];
  pairs.forEach((j, i) => {
    if (j === null) return;
    from[i].set(b.reader, b.copy.lines[j]);
    rowOfB[j] = from[i];
  });
  // A line only the second one read goes after the one it had above.
  b.copy.lines.forEach((line, j) => {
    if (rowOfB[j]) return;
    rowOfB[j] = new Map([[b.reader, line]]);
    from.splice(j ? from.indexOf(rowOfB[j - 1]) + 1 : 0, 0, rowOfB[j]);
  });
  for (const other of others) {
    const lines = other.copy.lines.map((l) => l.line);
    const to = pairLines(from.map((row) => [...row.values()][0].line), lines, mark);
    pairInOrder(to, lines.length);
    to.forEach((j, i) => void (j !== null && from[i].set(other.reader, other.copy.lines[j])));
  }
  const rows = from.map((row): Row => {
    const present = voices.filter((voice) => row.has(voice.reader));
    const cells = Object.fromEntries(
      LINE_KEYS.map((key) => [
        key,
        cellOf(key, present.map((voice) => ({ value: row.get(voice.reader)!.line[key], block: row.get(voice.reader)!.block, voice })), mark),
      ]),
    ) as Row["cells"];
    return { cells, from: row, doubtful: new Set(present.map((voice) => voice.eyes(row.get(voice.reader)!.block))).size < 2 };
  });
  return { header, rows, mark };
}

// ------------------------------------------------------------------- state

/** Every value with its name, as in the contract's warnings. Lines beyond the contract's cap are not delivered. */
export const cellsOf = (m: Merged): { field: string; cell: Cell }[] => [
  ...HEADER_KEYS.map((key) => ({ field: key, cell: m.header[key] })),
  ...m.rows.slice(0, MAX_INVOICE_LINES).flatMap((row, i) => LINE_KEYS.map((key) => ({ field: lineField(i, key), cell: row.cells[key] }))),
];
export const openCells = (m: Merged) => cellsOf(m).filter(({ cell }) => !cell.settled);
export const linesInDoubt = (m: Merged) => m.rows.some((row) => row.doubtful);
const valueOf = (cell: Cell) => cell.options[cell.chosen].value;
const textOf = (cell: Cell, at = cell.chosen) => {
  const { value } = cell.options[at];
  return value === null ? null : String(value);
};
function settle(cell: Cell, at: number) {
  cell.chosen = at;
  cell.settled = true;
}
/**
 * The same when what decides is not the printed text. "Not printed" wins only over values that something kept already says
 * (`repeats`: a total copied as the subtotal): any other value read stays in doubt, because nothing read may be lost in silence.
 */
function settleUnlessLost(cell: Cell, at: number, repeats: (value: string) => boolean = () => false) {
  if (cell.options[at].value !== null || cell.options.every((o) => o.value === null || repeats(String(o.value)))) settle(cell, at);
}

// ------------------------------------------------------------------- tests

/** Whether a value is in a text; null when being in it would prove nothing. */
function printed(cell: Cell, value: Value, text: string, mark: DecimalMark): boolean | null {
  if (blank(value) || cell.kind === "number") return null;
  if (cell.kind === "text") return nameInWords(text, String(value));
  return inEvidence(pageEvidence(text, mark), cell.kind, String(value));
}
/** The only option printed in the text. None when "not printed" is one of them: a value that is there may belong to another field. */
function onlyPrinted(cell: Cell, text: string, mark: DecimalMark): number | null {
  // Pounds printed, and no other currency: whoever read pounds is right.
  if (cell.key === "currencyReference" && /£|\bGBP\b/.test(text) && !currencyDenied("GBP", text)) {
    const pounds = cell.options.findIndex((o) => o.value !== null && currencyCode(String(o.value)) === "GBP");
    return pounds < 0 ? null : pounds;
  }
  const seen = cell.options.map((o) => printed(cell, o.value, text, mark));
  return seen.includes(null) || seen.filter(Boolean).length !== 1 ? null : seen.indexOf(true);
}

/** The PDF's own text, when every page has one. */
export function settleByText(m: Merged, text: string) {
  for (const { cell } of openCells(m)) {
    const only = onlyPrinted(cell, text, m.mark);
    if (only !== null) settle(cell, only);
    else {
      // Nothing of what was read is printed: the reader that said so is right.
      const none = cell.options.findIndex((o) => o.value === null);
      if (none >= 0 && cell.kind !== "number" && cell.options.every((o, i) => i === none || printed(cell, o.value, text, m.mark) === false)) settle(cell, none);
    }
  }
}
/**
 * A line of a PDF by its own row, the only one with its description and its amount as whole cells: whoever copied the cell
 * whole is right, and the quantity is the one with a cell to itself (measured: "Notebook ruled 100 | 4 | 115.36" read as a
 * hundred of "Notebook ruled").
 */
export function settleByRows(m: Merged, sheets: PrintedRow[][]) {
  const printedRows = sheets.flat().map((row) => row.map(({ text }) => text.trim()));
  const isWhole = (cell: string, { value }: Option) => value !== null && !!letters(String(value)) && letters(cell) === letters(String(value));
  const isAmount = (cell: string, { value }: Option) => value !== null && /\d/.test(cell) && same("net", cell, value, m.mark);
  const isNumber = (cell: string, { value }: Option) => value !== null && /^\d+(?:\.\d+)?$/.test(cell) && Number(cell) === Number(value);
  for (const { cells } of m.rows) {
    const { description, quantity, net } = cells;
    if (description.settled && quantity.settled) continue;
    const found = printedRows.flatMap((row) => {
      const at = row.findIndex((cell) => description.options.some((o) => isWhole(cell, o)));
      const others = row.filter((_, i) => i !== at);
      return at >= 0 && others.some((cell) => net.options.some((o) => isAmount(cell, o))) ? [{ name: row[at], others }] : [];
    });
    if (found.length !== 1) continue;
    const [{ name, others }] = found;
    if (!description.settled) settle(description, description.options.findIndex((o) => isWhole(name, o)));
    const right = quantity.options.flatMap((o, i) => (others.some((cell) => isNumber(cell, o)) ? [i] : []));
    if (!quantity.settled && right.length === 1) settle(quantity, right[0]);
  }
}
/**
 * The tax a PDF prints, and the net amount beside it, when the figures prove them (see taxPrinted): they settle what only
 * one of them saw, and stand where neither saw anything. Without this, the sums would be tried as if there were no tax.
 */
export function settleByPrintedTax(m: Merged, sheets: PrintedRow[][], blocks: Block[]) {
  const { total, taxAmount, subtotal } = m.header;
  const found = total.settled ? taxPrinted(sheets, textOf(total), m.mark) : null;
  if (!found?.proven) return;
  const stand = (cell: Cell, value: string, nothing: (read: string) => boolean) => {
    const at = cell.options.findIndex((o) => o.value !== null && same(cell.key, o.value, value, m.mark));
    if (at >= 0) settle(cell, at);
    else if (cell.options.every((o) => o.value === null || nothing(String(o.value)))) {
      const block = blocks.findLast(({ text }) => text?.includes(value)) ?? blocks[0];
      cell.options = [{ value, block, readers: cell.options.flatMap((o) => o.readers), eyes: new Set(cell.options.flatMap((o) => [...o.eyes])) }];
      settle(cell, 0);
    }
  };
  stand(taxAmount, found.tax, (read) => parseAmount(read, m.mark) === 0n);
  if (found.net !== null) stand(subtotal, found.net, (read) => same("total", read, textOf(total), m.mark));
}
/** What another pair of eyes copied of the whole paper backs the only value that is in it. */
export function backByCopy(m: Merged, text: string, eyes: string) {
  for (const { cell } of openCells(m)) {
    const only = onlyPrinted(cell, text, m.mark);
    if (only !== null) cell.options[only].eyes.add(eyes);
  }
}
/** A narrow answer about a field backs the value it repeats. A new value, or "not printed", backs none. */
export function backByAnswer(m: Merged, cell: Cell, answer: string, eyes: string) {
  if (!answer.trim()) return;
  // Asked for a subtotal that only one of them saw, a model answers with the total: that proves no subtotal is printed.
  const repeatsTotal = cell.key === "subtotal" && cell.options.some((o) => o.value === null) && blank(textOf(m.header.taxAmount));
  if (repeatsTotal && same("total", answer, textOf(m.header.total), m.mark)) return;
  const value = cell.kind === "number" ? Number(answer) : answer;
  if (typeof value === "number" && !Number.isFinite(value)) return;
  cell.options.find((o) => o.value !== null && same(cell.key, o.value, value, m.mark))?.eyes.add(eyes);
}

/**
 * A value two different pairs of eyes saw, and more than any other. On a blurred photo (`blurred`) eyes that saw two
 * different values of a field count for neither: up close a model changes its answer there, right or wrong (measured: a
 * date read well gave way to the other model's mistake).
 */
export function settleByMajority(m: Merged, blurred = false) {
  for (const { cell } of openCells(m)) {
    const sizes = cell.options.map((o) => (blurred ? [...o.eyes].filter((eyes) => cell.options.every((other) => other === o || !other.eyes.has(eyes))) : [...o.eyes]).length);
    const size = Math.max(...sizes);
    const best = sizes.indexOf(size);
    if (size >= 2 && sizes.every((other, i) => i === best || other < size)) settleUnlessLost(cell, best);
    if (!cell.settled) cell.chosen = likeliest(cell.options);
  }
}

/** More combinations than these prove nothing: one could tie by chance. */
const MAX_COMBINATIONS = 256;
/**
 * Tries every combination of what is open; a field is settled when every combination that holds has the same value in it.
 */
function settleByTrying(cells: Cell[], holds: () => boolean, repeats?: (value: string) => boolean) {
  const open = cells.filter((cell) => !cell.settled);
  if (!open.length || open.reduce((n, cell) => n * cell.options.length, 1) > MAX_COMBINATIONS) return;
  const before = open.map((cell) => cell.chosen);
  const good = open.map(() => new Set<number>());
  const go = (at: number) => {
    if (at === open.length) {
      if (holds()) open.forEach((cell, i) => good[i].add(cell.chosen));
      return;
    }
    for (let i = 0; i < open[at].options.length; i++) {
      open[at].chosen = i;
      go(at + 1);
    }
  };
  go(0);
  open.forEach((cell, i) => {
    cell.chosen = before[i];
    const [only] = good[i];
    if (good[i].size === 1) settleUnlessLost(cell, only, repeats);
  });
}
const totalsOf = (m: Merged) => ({ subtotal: textOf(m.header.subtotal), taxAmount: textOf(m.header.taxAmount), total: textOf(m.header.total) });

/** Exact sums, first of the whole invoice and then of its three totals alone. */
export function settleBySums(m: Merged) {
  const totals = TOTAL_FIELDS.map((key) => m.header[key]);
  const nets = () => m.rows.map((row) => ({ net: textOf(row.cells.net) }));
  const { total } = m.header;
  const repeatsTotal = (value: string) => total.settled && same("total", value, textOf(total), m.mark);
  settleByTrying([...totals, ...m.rows.map((row) => row.cells.net)], () => invoiceSumsChecked(totalsOf(m), nets(), m.mark) && !invoiceSumWarnings(totalsOf(m), nets(), m.mark).length, repeatsTotal);
  // "Not printed" stands until a sum contradicts it: a total copied as the subtotal always ties with itself.
  settleByTrying(totals, () => {
    const fields = totalsOf(m);
    return Object.values(fields).every((v) => blank(v) || parseAmount(v!, m.mark) !== null) && !invoiceSumWarnings(fields, [], m.mark).length;
  }, repeatsTotal);
}
/**
 * The tax of the lines, one reader's whole column against the other's: line by line, one of them alone would tie by
 * chance. A full column that adds up to the invoice's tax is the one printed. One that adds up to more is not (measured:
 * the tax of the whole paper copied on every line), so where the other reader saw none there is none.
 */
export function settleLineTax(m: Merged, readers: readonly number[]) {
  const open = m.rows.map((row) => row.cells.gst).filter((cell) => !cell.settled);
  if (!open.length || linesInDoubt(m) || !m.header.taxAmount.settled) return;
  const tax = parseAmount(textOf(m.header.taxAmount) ?? "0", m.mark);
  if (tax === null || tax < 0n) return;
  const columns = readers.map((reader) => {
    const values = m.rows.map((row) => row.from.get(reader)?.line.gst ?? null);
    const amounts = values.map((v) => (blank(v) ? 0n : parseAmount(v!, m.mark)));
    if (amounts.some((v) => v === null || v < 0n)) return { reader, state: "unknown" as const };
    const sum = amounts.reduce((x, y) => x! + y!, 0n)!;
    if (values.every(blank)) return { reader, state: "empty" as const };
    return { reader, state: sum > tax ? ("wrong" as const) : sum === tax && !values.some(blank) ? ("ties" as const) : ("unknown" as const) };
  });
  const ties = columns.filter(({ state }) => state === "ties");
  const empty = columns.filter(({ state }) => state === "empty");
  const right = ties.length === 1 ? ties[0] : !ties.length && empty.length && columns.every(({ state }) => state === "empty" || state === "wrong") ? empty[0] : null;
  if (!right) return;
  for (const cell of open) {
    const at = cell.options.findIndex((o) => o.readers.includes(right.reader));
    if (at >= 0) settleUnlessLost(cell, at, (value) => parseAmount(value, m.mark) === tax);
  }
}
/** A date that exists, and no invoice due before it was issued. */
export function settleByDates(m: Merged) {
  const { invoiceDate, dueDate } = m.header;
  settleByTrying([invoiceDate, dueDate], () => {
    const [issued, due] = [textOf(invoiceDate), textOf(dueDate)];
    const [from, to] = [issued && parseDate(issued), due && parseDate(due)];
    return (!issued || !!from) && (!due || !!to) && !(from && to && to < from);
  });
}
/** Lines only one reader saw: when its own reading ties to the penny and the other's does not, its lines are the ones printed. */
export function settleLinesBySums(m: Merged, voices: Voice[]) {
  if (!linesInDoubt(m)) return;
  const ties = ({ copy }: Voice) => {
    const lines = copy.lines.map((l) => l.line);
    return invoiceSumsChecked(copy.fields, lines, m.mark) && !invoiceSumWarnings(copy.fields, lines, m.mark).length;
  };
  const right = voices.slice(0, 2).filter(ties);
  if (right.length !== 1) return;
  m.rows = m.rows.filter((row) => !row.doubtful || row.from.has(right[0].reader));
  for (const row of m.rows) row.doubtful = false;
}

const LEGAL_FORM = /^(?:LTD|LIMITED|LLP|LLC|PLC|INC|CO|COMPANY|THE|AND)$/;
/**
 * Whether one name is the other with more words ("Quay Stores", "Quay Stores (Jersey) Ltd"). The supplier decides whose
 * cost it is, and the small model sometimes joins two names that only share a word (measured): that one is asked.
 */
export function nameWithin(a: string, b: string): boolean {
  const [x, y] = [a, b].map((name) => name.split(/\s+/).map(letters).filter((word) => word && !LEGAL_FORM.test(word)));
  const [few, many] = x.length <= y.length ? [x, y] : [y, x];
  return few.length > 0 && few.every((word) => many.includes(word));
}

/**
 * Two texts the small model says name the same thing are one value, kept as the PDF prints it when it does. Never when
 * their figures differ ("20 mm" and "28 mm").
 */
export function joinTexts(m: Merged, cell: Cell, text: string | null) {
  const [a, b] = cell.options;
  if (!b || a.value === null || b.value === null || digits(String(a.value)) !== digits(String(b.value))) return;
  const shown = text === null ? [] : [a, b].filter((o) => nameInWords(text, String(o.value)));
  const kept = shown.sort((x, y) => String(y.value).length - String(x.value).length)[0] ?? a;
  const joined: Option = { ...kept, readers: [...a.readers, ...b.readers], eyes: new Set([...a.eyes, ...b.eyes]) };
  cell.options.splice(0, 2, joined);
  cell.settled = cell.options.length < 2;
  cell.chosen = likeliest(cell.options);
}

// ------------------------------------------------------------------ result

/** The values kept, as one copy that is checked like any other. */
export function mergedCopy(m: Merged, base: InvoiceCopy): InvoiceCopy {
  const source: InvoiceCopy["source"] = {};
  for (const key of HEADER_KEYS) {
    const { value, block } = m.header[key].options[m.header[key].chosen];
    if (value !== null && block) source[key] = block;
  }
  const lines = m.rows.map((row, local) => {
    const { cells } = row;
    return {
      line: { description: textOf(cells.description), quantity: valueOf(cells.quantity) as number | null, net: textOf(cells.net), gst: textOf(cells.gst) },
      block: cells.net.options[cells.net.chosen].block!,
      local,
    };
  });
  const { supplierGstNumber, ...header } = m.header;
  return {
    fields: Object.fromEntries(Object.entries(header).map(([key, cell]) => [key, textOf(cell)])) as InvoiceCopy["fields"],
    supplierGstNumber: textOf(supplierGstNumber),
    source,
    lines,
    blocks: [...new Set([...base.blocks, ...Object.values(source), ...lines.map((l) => l.block)])],
    parts: new Map(),
    transcripts: new Map(),
    mark: m.mark,
  };
}

/** What is left for the person: the fields in doubt, with who read what. */
export function doubts(m: Merged): { warnings: InvoiceWarning[]; choices: NonNullable<InvoiceReading["crossCheck"]>["choices"] } {
  const open = openCells(m);
  return {
    warnings: [
      ...open.map(({ field }) => ({ field, code: "readers_disagree" as const })),
      ...(linesInDoubt(m) ? [{ field: "lines", code: "readers_disagree" as const }] : []),
    ],
    choices: open.map(({ field, cell }) => ({
      field,
      values: cell.options.map((o) => {
        const value = String(o.value ?? "");
        return { value: ((cell.kind === "date" && dateForTheApp(value)) || value).slice(0, 300), readers: o.readers };
      }),
    })),
  };
}
