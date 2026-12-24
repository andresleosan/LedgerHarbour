import { z } from "zod";
import {
  invoiceReadingSchema,
  statementReadingSchema,
  type InvoicePaper,
  type InvoiceReading,
  type InvoiceWarning,
  type StatementReadingOutput,
  type StatementWarning,
  INVOICE_WARNING_CODES,
  STATEMENT_WARNING_CODES,
} from "../contract.ts";
import type { DocumentInterpreter, DocumentTask } from "../egress/documents.ts";
import { LOCAL_MODEL, recorded } from "../double/steps.ts";
import type { JobAudit } from "../double/types.ts";
import { fitImage, imageHalves, longSide, sharpness } from "../documents/image.ts";
import { loadPdf } from "../documents/pdf.ts";
import {
  LlmError,
  UnreadableDocumentError,
  type JobFile,
  type LlmClient,
  type PdfPage,
} from "../types.ts";
import {
  checkStatementPage,
  repairSignsFromBalances,
  uncheckedSigns,
  withoutBalanceRows,
  type StatementPart,
} from "./balances.ts";
import {
  amountInEvidence,
  canonicalAmount,
  currencyCode,
  currencyDenied,
  dateForTheApp,
  inEvidence,
  isoDate,
  normaliseIdentifier,
  pageEvidence,
  parseAmount,
  sameValue,
  identifierInEvidence,
  dateInEvidence,
  detectDecimalMark,
  foreignPrinted,
  parseDate,
  parseMonthDay,
  type DecimalMark,
  type ValueKind,
} from "./evidence.ts";
import {
  agreedPaper,
  joinedPaper,
  lookAtPaper,
  paperAnswer,
  paperAnswerRead,
  PAPER_INSTRUCTION,
  paperInText,
  paperVeto,
  vetoed,
  paperOf,
  UNSURE,
} from "./paper.ts";
import { invoiceNotFound, lookIndependently, nameInWords, namePrinted, rowsOf, statementNotFound, type IndependentReader } from "./independent.ts";
import {
  datesDenied,
  differentInvoices,
  discountsPrinted,
  gstNumberDenied,
  invoiceNumbersPrinted,
  linesDenied,
  numberDenied,
  pagesMissing,
  placedRows,
  printedRows,
  supplierIsCustomer,
  taxPrinted,
  totalsOfSeveral,
  type PrintedRow,
} from "./printed.ts";
import { readStatementLayout, type StatementLayout } from "./statement-layouts.ts";
import {
  INVOICE_CHECK_LONG_SIDE,
  modelSecondReader,
  READING_SYSTEM,
  type InvoiceCheck,
  type SecondReader,
  type StatementPageCheck,
} from "./second-reader.ts";

export {
  modelSecondReader,
  specialistSecondReader,
  type SecondReader,
} from "./second-reader.ts";

export type Reading =
  | { kind: "invoice_read"; output: InvoiceReading }
  | { kind: "statement_read"; output: StatementReadingOutput };

export interface ReadOptions {
  /** Compared with the model on image pages; defaults to a focused second pass of the same model. */
  secondReader?: SecondReader;
  /**
   * Another model that copies the text of each image page; every value read
   * from it must be there (see independent.ts). Without it, or when it fails,
   * nothing on an image counts as proven.
   */
  independent?: IndependentReader | null;
  /**
   * Hybrid mode only: Codex reads the text of each part, cleaned of names, addresses and account numbers (see
   * egress/documents.ts), in place of the local model. Every check stays local, against the real page. A part it
   * gives back as null, and every part without it, is read by the local model as always.
   */
  external?: DocumentInterpreter | null;
  /** Where the copies of photos made to be read outside are written down. */
  audit?: JobAudit | null;
  signal?: AbortSignal;
  /** Page text per invoice call; defaults to BLOCK_CHARS. */
  blockChars?: number;
  /**
   * Called before each statement page and each invoice block, with its number
   * (from 1) and how many there are. The job loop reports progress here and
   * lets waiting interactive jobs run.
   */
  onStep?(step: number, steps: number): Promise<void> | void;
}

/** Contract caps. Warnings beyond them are dropped in a fixed order. */
export const MAX_INVOICE_LINES = 20;
export const MAX_INVOICE_WARNINGS = 50;
export const MAX_STATEMENT_WARNINGS = 200;
/**
 * A photo whose sharpness (variance of the Laplacian, documents/image.ts) is
 * below this is blurred: what no sum or balance checks is flagged even when
 * both readings agree, because two readings by the same model share its
 * mistakes (measured: a blurred "01/08/2026" read "01/09/2026" twice; names,
 * account numbers and descriptions misread the same way). Clean invented
 * photos measure 690-2110 and blurred ones 4-53.
 */
export const BLURRED_BELOW = 150;
/**
 * Also true for a photo no larger than the reduced copy of the second reading:
 * both readings then see the same picture, so their agreement proves nothing
 * (measured: a 760 px photo with its date and GST number misread twice alike).
 */
export async function blurred(image: Uint8Array) {
  const side = await longSide(image);
  if (side !== null && side <= INVOICE_CHECK_LONG_SIDE) return true;
  const value = await sharpness(image);
  return value !== null && value < BLURRED_BELOW;
}

/**
 * Line dates that do not fit the others: outside the statement period, or a
 * single date out of order between its neighbours. Dates that cannot be
 * parsed are left alone. Needs no model.
 */
export function incoherentDates(dates: string[], periodStart = "", periodEnd = ""): number[] {
  const parsed = dates.map((d) => (d.trim() ? parseDate(d) : null));
  const start = periodStart.trim() ? parseDate(periodStart) : null;
  const end = periodEnd.trim() ? parseDate(periodEnd) : null;
  const known = parsed.filter((d): d is string => d !== null);
  const descending = known.length > 1 && known[0] > known.at(-1)!;
  const out: number[] = [];
  parsed.forEach((d, i) => {
    if (d === null) return;
    if ((start && end && start <= end && (d < start || d > end))) return void out.push(i);
    const before = parsed.slice(0, i).findLast((x) => x !== null);
    const after = parsed.slice(i + 1).find((x) => x !== null);
    if (!before || !after) return;
    const [lo, hi] = descending ? [after, before] : [before, after];
    if (lo <= hi && (d < lo || d > hi)) out.push(i);
  });
  return out;
}

/**
 * Longest answer of the rereading of a statement page, its thinking included: some 90 seconds. A limit in seconds made the
 * reading depend on how fast the card was at that moment (measured: the same page reread one time and not the next).
 */
export const REREAD_MAX_TOKENS = 4096;
/**
 * Page text per invoice call: at most about 4000 tokens (figures take a token
 * for every 1.6 characters, measured), against a context of 32768.
 */
export const BLOCK_CHARS = 6000;
/**
 * Longest answer of a reading. A movement or an invoice line takes 60 to 70
 * tokens (measured), so 4096 lost every statement with a page of more than
 * about 58 movements: the answer was cut and the whole document failed.
 */
export const MAX_TOKENS = 8192;
/** How often one document's text may be halved after an answer that did not fit. */
export const MAX_SPLITS = 4;
/** Text shorter than this whose answer still does not fit is not a matter of size (the model is repeating itself). */
const MIN_SPLIT_CHARS = 1000;

/** A text in two halves, cut between rows; null when it is too short to be worth it. */
export function halves(text: string): [string, string] | null {
  if (text.length < MIN_SPLIT_CHARS) return null;
  const rows = text.split("\n");
  let at = 1;
  for (let size = rows[0].length; at < rows.length - 1 && size < text.length / 2; at++) size += rows[at].length + 1;
  return at < rows.length ? [rows.slice(0, at).join("\n"), rows.slice(at).join("\n")] : null;
}
const tooLong = (error: unknown) => error instanceof LlmError && error.reason === "cut_off";

// The model transcribes; warnings are the reader's own findings, never the model's.
// One call may return more lines than the contract keeps, so the cap is visible.
const invoiceTranscriptSchema = invoiceReadingSchema
  .omit({ warnings: true, textLayer: true, checks: true, paper: true, independentReading: true })
  .extend({
    lines: z.array(invoiceReadingSchema.shape.lines.element).max(100),
  });
export type InvoiceTranscript = z.infer<typeof invoiceTranscriptSchema> & {
  paper: InvoicePaper;
  /** Of a photo: how many papers it shows, when it is more than one. */
  papers?: number;
};

/**
 * What the model is asked for: every value a string, an empty string when it
 * is not printed. A "string or null" choice lost every amount (measured): the
 * model starts an amount as a JSON number, the grammar forbids it, and null is
 * the only token left. With strings only, the worst case is an empty string,
 * which becomes null here and an omission, never an invented value.
 */
function invoiceAnswer(text: (max: number) => z.ZodType<string | null>) {
  return z.object({
    fields: z.strictObject(
      Object.fromEntries(
        Object.keys(invoiceReadingSchema.shape.fields.shape).map((k) => [k, text(300)]),
      ) as Record<keyof InvoiceTranscript["fields"], z.ZodType<string | null>>,
    ),
    supplierGstNumber: text(40),
    lines: z
      .array(
        z.strictObject({
          description: text(300),
          quantity: z.number().nullable(),
          net: text(40),
          gst: text(40),
        }),
      )
      .max(100),
  });
}
/** Sent to the engine: strings only, no unknown keys. */
const INVOICE_MODEL_SCHEMA = z.toJSONSchema(
  invoiceAnswer((max) => z.string().max(max)).extend(paperAnswer).strict(),
  { target: "draft-7" },
);
/** Read back: a null (from another engine or a simulation) means not printed, like "". */
const invoiceModelSchema = invoiceAnswer((max) => z.string().max(max).nullable()).extend(paperAnswerRead);
const blank = (value: string | null) => (value?.trim() ? value : null);
function invoiceFromModel(
  answer: z.infer<typeof invoiceModelSchema>,
): InvoiceTranscript {
  return { paper: paperOf(answer), ...invoiceTranscriptSchema.parse({
    fields: Object.fromEntries(
      Object.entries(answer.fields).map(([k, v]) => [k, k === "currencyReference" ? currencyCode(v) : blank(v)]),
    ),
    supplierGstNumber: blank(answer.supplierGstNumber),
    lines: answer.lines.map((l) => ({
      description: blank(l.description),
      quantity: l.quantity,
      net: blank(l.net),
      gst: blank(l.gst),
    })),
  }) };
}
const statementTranscriptSchema = statementReadingSchema.omit({
  warnings: true,
  textEvidence: true,
  independentReading: true,
});
const INVOICE_INSTRUCTION =
  "Extract this invoice. Use an empty string for a value that is not printed. Copy individual goods or services, excluding tax and total rows; a line's net is the amount printed on that line.";

/** The same question for Codex. */
export const INVOICE_TASK: DocumentTask<InvoiceTranscript> = {
  kind: "invoice",
  instruction: READING_SYSTEM + " " + INVOICE_INSTRUCTION + " " + PAPER_INSTRUCTION,
  schema: INVOICE_MODEL_SCHEMA,
  parse: { parse: (value) => invoiceFromModel(invoiceModelSchema.parse(value)) },
};

async function extract<T>(
  llm: LlmClient,
  block: { text: string | null; image: PdfPage | null },
  parse: z.ZodType<T>,
  instruction: string,
  options: ReadOptions,
  thinking: "off" | "low" = "off",
  schema: Record<string, unknown> = z.toJSONSchema(parse, { target: "draft-7" }),
  maxTokens = MAX_TOKENS,
) {
  options.signal?.throwIfAborted();
  const images = block.image ? [await block.image.render()] : [];
  return llm.completeJson({
    system: READING_SYSTEM + " " + instruction,
    user: block.text ?? "Page " + block.image!.page + " = image 1",
    images,
    parse,
    schema,
    maxTokens,
    thinking,
    signal: options.signal,
  });
}

/** Second reading of an image; a failed second reading leaves the values unconfirmed. */
async function secondReading<T>(read: () => Promise<T>, signal?: AbortSignal) {
  try {
    return await read();
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof UnreadableDocumentError) throw error;
    return null;
  }
}

const TRANSCRIBE_INSTRUCTION =
  "Copy all the text of this page image, row by row from top to bottom, exactly as printed: every name, number, date, amount, sign and heading, stamps and handwriting included. One string per printed row; separate its columns with three spaces and keep an amount in the row and column order where it is printed. Do not correct, translate, summarise, reorder or leave anything out.";
const transcriptSchema = z.strictObject({ rows: z.array(z.string().max(500)).max(400) });

/** The text of an image page, copied by the local model: the image itself never leaves. Null when it cannot be copied whole. */
export async function transcribe(llm: LlmClient, image: PdfPage, options: ReadOptions) {
  try {
    const { rows } = await extract(llm, { text: null, image }, transcriptSchema, TRANSCRIBE_INSTRUCTION, options);
    return rows.map((row) => row.trimEnd()).join("\n").trim() || null;
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof LlmError) return null;
    throw error;
  }
}

/** What was asked outside of each part: its answer, and the text it was read from. */
type Outside<K, T> = Map<K, { answer: Promise<T | null>; text: string }>;
async function askOutside<K, T>(
  parts: { key: K; block: Block; header: string }[],
  task: DocumentTask<T>,
  llm: LlmClient,
  options: ReadOptions,
  yieldTo: () => Promise<void> | void,
): Promise<Outside<K, T>> {
  const out: Outside<K, T> = new Map();
  if (!options.external) return out;
  const ready: { key: K; text: string }[] = [];
  for (const { key, block, header } of parts) {
    if (block.text === null) await yieldTo();
    const text = block.text ?? (await recorded(options.audit, { step: "copy_text", by: LOCAL_MODEL }, () => transcribe(llm, block.image!, options), (copy) => ({ ok: copy !== null })));
    if (text !== null) ready.push({ key, text: block.text === null ? header + text : text });
  }
  const answers = await options.external.interpret(ready.map((part) => part.text), task, options.signal, yieldTo);
  ready.forEach(({ key, text }, i) => out.set(key, { answer: answers[i], text }));
  return out;
}

/** The pages of a file; each image page is rendered once and shared by every reading and check. */
export async function openPages(file: JobFile): Promise<PdfPage[]> {
  if (!file.bytes.length || file.bytes.length > 10 * 1024 * 1024)
    throw new UnreadableDocumentError();
  const loaded: PdfPage[] =
    file.mimeType === "application/pdf"
      ? await loadPdf(file.bytes)
      : [{ page: 1, text: null, render: () => fitImage(file.bytes) }];
  return loaded.map((p) => {
    let image: Promise<Uint8Array> | undefined;
    return { ...p, render: () => (image ??= p.render()) };
  });
}

export async function readDocument(
  kind: Reading["kind"],
  file: JobFile,
  llm: LlmClient,
  options: ReadOptions = {},
): Promise<Reading> {
  const pages = await openPages(file);
  // Without a text layer and without vision nothing on the page can be read.
  if (pages.some((p) => p.text === null) && !llm.supportsImages)
    throw new UnreadableDocumentError();
  const second = options.secondReader ?? modelSecondReader(llm);
  // Whatever ends the reading ends what is still being asked outside.
  const ended = new AbortController();
  const own: ReadOptions = options.external
    ? { ...options, signal: options.signal ? AbortSignal.any([options.signal, ended.signal]) : ended.signal }
    : options;
  try {
    if (kind === "invoice_read") return { kind, output: await readInvoice(pages, llm, second, own) };
    return { kind, output: await readStatement(pages, llm, second, own) };
  } catch (error) {
    // What came back from outside does not make a document: the local model reads it whole, as in local mode.
    if (!options.external || !(error instanceof UnreadableDocumentError)) throw error;
    ended.abort();
    options.signal?.throwIfAborted();
    return readDocument(kind, file, llm, { ...options, external: null });
  } finally {
    ended.abort();
  }
}

// ---------------------------------------------------------------- invoices

/**
 * Warning field names, at most 60 characters:
 * supplier, invoiceNumber, invoiceDate, dueDate, subtotal, taxAmount, total,
 * currencyReference, supplierGstNumber, lines, lines[i].description,
 * lines[i].quantity, lines[i].net, lines[i].gst, and document (an image whose
 * second reading failed, so nothing on it is confirmed). i counts from 0.
 */
export const INVOICE_FIELD_ORDER = [
  "supplier",
  "invoiceNumber",
  "invoiceDate",
  "dueDate",
  "subtotal",
  "taxAmount",
  "total",
  "currencyReference",
  "supplierGstNumber",
  "lines",
  "description",
  "quantity",
  "net",
  "gst",
  "document",
] as const;
export const HEADER_FIELDS = [
  "supplier",
  "invoiceNumber",
  "invoiceDate",
  "dueDate",
  "currencyReference",
] as const;
export const TOTAL_FIELDS = ["subtotal", "taxAmount", "total"] as const;
const ON_EVERY_PAPER = ["supplier", "invoiceNumber", "invoiceDate", "total", "currencyReference"] as const;
export type FieldKey =
  | (typeof HEADER_FIELDS)[number]
  | (typeof TOTAL_FIELDS)[number]
  | "supplierGstNumber";
export const FIELD_KIND: Record<FieldKey, ValueKind> = {
  supplier: "text",
  invoiceNumber: "identifier",
  invoiceDate: "date",
  dueDate: "date",
  currencyReference: "identifier",
  subtotal: "amount",
  taxAmount: "amount",
  total: "amount",
  supplierGstNumber: "identifier",
};
/** Only these are checked against their page: amounts, dates and numbers. The supplier is, against the whole text (see supplierDenied). */
const EVIDENCE_FIELDS: FieldKey[] = [
  "invoiceNumber",
  "invoiceDate",
  "dueDate",
  "subtotal",
  "taxAmount",
  "total",
  "supplierGstNumber",
];
export const LINE_KIND = {
  description: "text",
  quantity: "number",
  net: "amount",
  gst: "amount",
} as const;

export interface Block {
  text: string | null;
  image: PdfPage | null;
}

/** Text pages are grouped up to BLOCK_CHARS, split by rows; each image page is its own block. */
export function invoiceBlocks(pages: PdfPage[], limit = BLOCK_CHARS): Block[] {
  const blocks: Block[] = [];
  let current: string | null = null;
  const flush = () => {
    if (current !== null) blocks.push({ text: current, image: null });
    current = null;
  };
  for (const page of pages) {
    if (page.text === null) {
      flush();
      blocks.push({ text: null, image: page });
      continue;
    }
    const rows = ("Page " + page.page + "\n" + page.text).split("\n");
    for (const whole of rows)
      for (let at = 0; at < Math.max(whole.length, 1); at += limit) {
        const row = whole.slice(at, at + limit);
        if (current !== null && current.length + 1 + row.length > limit)
          flush();
        current = current === null ? row : current + "\n" + row;
      }
  }
  flush();
  return blocks;
}

export function lineField(i: number, key: string) {
  return "lines[" + i + "]." + key;
}

function warningRank(w: { field: string }) {
  const m = /^lines\[(\d+)\]\.(\w+)$/.exec(w.field);
  const name = m ? m[2] : w.field;
  const at = INVOICE_FIELD_ORDER.indexOf(name as never);
  return [m ? 1 : 0, m ? +m[1] : 0, at < 0 ? INVOICE_FIELD_ORDER.length : at];
}

/** Unique, in a fixed order, cut at the contract's cap. */
export function capInvoiceWarnings(warnings: InvoiceWarning[]) {
  const seen = new Set<string>();
  return warnings
    .filter((w) => {
      const key = w.field + "\u0000" + w.code;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((w) => ({ w, rank: warningRank(w) }))
    .sort((a, b) => {
      for (let i = 0; i < 3; i++)
        if (a.rank[i] !== b.rank[i]) return a.rank[i] - b.rank[i];
      return (
        INVOICE_WARNING_CODES.indexOf(a.w.code) -
        INVOICE_WARNING_CODES.indexOf(b.w.code)
      );
    })
    .map(({ w }) => w)
    .slice(0, MAX_INVOICE_WARNINGS);
}

/**
 * Exact sums in pence: subtotal + tax = total (subtotal = total when no tax is printed), and lines = subtotal (or
 * total when there is neither subtotal nor tax; with a tax but no subtotal, total or total less tax: a till roll prints the
 * tax its prices already have, and a list that adds up to neither lacks lines). With `discounts` (what the paper prints as taken off, without sign)
 * the lines may also be the subtotal plus one of them, to the penny.
 */
export function invoiceSumWarnings(
  fields: Pick<InvoiceReading["fields"], "subtotal" | "taxAmount" | "total">,
  lines: { net: string | null }[],
  mark: DecimalMark = ".",
  discounts: bigint[] = [],
): InvoiceWarning[] {
  const amount = (v: string | null) => (v && v.trim() ? parseAmount(v, mark) : null);
  const subtotal = amount(fields.subtotal);
  const tax = amount(fields.taxAmount);
  const total = amount(fields.total);
  const out: InvoiceWarning[] = [];
  if (subtotal !== null && tax !== null && total !== null && subtotal + tax !== total)
    for (const field of TOTAL_FIELDS) out.push({ field, code: "sum_mismatch" });
  // Without any tax printed, the total is the subtotal.
  if (subtotal !== null && !fields.taxAmount?.trim() && total !== null && subtotal !== total)
    out.push({ field: "subtotal", code: "sum_mismatch" }, { field: "total", code: "sum_mismatch" });
  const nets = lines.filter((l) => l.net !== null && l.net.trim());
  const values = nets.map((l) => parseAmount(l.net!, mark));
  const target =
    subtotal !== null
      ? (["subtotal", subtotal] as const)
      : tax === null && !fields.taxAmount?.trim() && total !== null
        ? (["total", total] as const)
        : null;
  const sum = values.length && values.every((v) => v !== null) ? values.reduce((a, b) => a! + b!, 0n)! : null;
  if (!target && !fields.subtotal?.trim() && tax !== null && total !== null && sum !== null && ![total, total - tax].some((right) => sum === right || discounts.includes(sum - right)))
    out.push({ field: "lines", code: "sum_mismatch" }, { field: "total", code: "sum_mismatch" });
  const over = target && sum !== null ? sum - target[1] : 0n;
  if (target && over !== 0n && !discounts.includes(over))
    out.push(
      { field: "lines", code: "sum_mismatch" },
      { field: target[0], code: "sum_mismatch" },
    );
  return out;
}

/**
 * Whether the sum checks above covered the whole invoice: every line has a
 * readable net, the lines are checked against the subtotal and subtotal + tax
 * (or the subtotal alone, without tax) against the total, or (an invoice with
 * neither subtotal nor tax) the lines against the total. Says only that the checks ran, not that they passed.
 */
export function invoiceSumsChecked(
  fields: Pick<InvoiceReading["fields"], "subtotal" | "taxAmount" | "total">,
  lines: { net: string | null }[],
  mark: DecimalMark = ".",
) {
  const amount = (v: string | null) => (v && v.trim() ? parseAmount(v, mark) : null);
  if (amount(fields.total) === null || !lines.length) return false;
  if (lines.some((l) => amount(l.net) === null)) return false;
  const noTax = !fields.taxAmount?.trim();
  if (amount(fields.subtotal) !== null) return noTax || amount(fields.taxAmount) !== null;
  return !fields.subtotal?.trim() && noTax;
}

/**
 * Lines with their tax inside, as a till or a small trader prints them: they add up to the total, and the subtotal is the
 * total less the tax or, on a till's roll, the total again. Nothing is wrong in it, but nothing ties each line's tax: it is
 * neither doubted nor counted as tied.
 */
export function taxInsideLines(
  fields: Pick<InvoiceReading["fields"], "subtotal" | "taxAmount" | "total">,
  lines: { net: string | null }[],
  mark: DecimalMark = ".",
  discounts: bigint[] = [],
) {
  const [subtotal, tax, total] = TOTAL_FIELDS.map((key) => (fields[key]?.trim() ? parseAmount(fields[key], mark) : null));
  if (total === null || total <= 0n || tax === null || tax <= 0n || tax * 2n >= total) return false;
  if (subtotal !== total && subtotal !== total - tax) return false;
  return lines.some(({ net }) => net?.trim()) && !invoiceSumWarnings({ subtotal: null, taxAmount: null, total: fields.total }, lines, mark, discounts).length;
}

/**
 * A model may stop copying lines at the contract's limit even though the
 * transcript allows more. Exactly MAX_INVOICE_LINES lines whose nets add up
 * to less than the subtotal (or the total, without tax) mean lines are missing.
 */
export function linesCutAtLimit(
  fields: Pick<InvoiceReading["fields"], "subtotal" | "taxAmount" | "total">,
  lines: { net: string | null }[],
  mark: DecimalMark = ".",
) {
  if (lines.length !== MAX_INVOICE_LINES) return false;
  const amount = (v: string | null) => (v && v.trim() ? parseAmount(v, mark) : null);
  const target =
    amount(fields.subtotal) ??
    (!fields.taxAmount?.trim() ? amount(fields.total) : null);
  if (target === null) return false;
  let sum = 0n;
  for (const line of lines) {
    if (!line.net?.trim()) continue;
    const net = amount(line.net);
    if (net === null) return false;
    sum += net;
  }
  const abs = (v: bigint) => (v < 0n ? -v : v);
  return abs(sum) < abs(target);
}

function amountValues(part: InvoiceTranscript) {
  return [
    part.fields.subtotal,
    part.fields.taxAmount,
    part.fields.total,
    ...part.lines.flatMap((l) => [l.net, l.gst]),
  ].join("\n");
}

function compareInvoice(
  reading: InvoiceTranscript,
  check: InvoiceCheck,
  fields: FieldKey[],
  lines: { local: number; global: number }[],
  mark: DecimalMark,
): InvoiceWarning[] {
  const out: InvoiceWarning[] = [];
  const disagree = (field: string) =>
    out.push({ field, code: "readers_disagree" });
  for (const key of fields) {
    if (!(key in check)) continue;
    const mine =
      key === "supplierGstNumber" ? reading.supplierGstNumber : reading.fields[key];
    if (!sameValue(FIELD_KIND[key], mine, check[key], mark)) disagree(key);
  }
  if (check.lines) {
    if (check.lines.length !== reading.lines.length) disagree("lines");
    for (const { local, global } of lines) {
      const other = check.lines[local];
      if (!other) continue;
      for (const key of Object.keys(LINE_KIND) as (keyof typeof LINE_KIND)[])
        if (key in other && !sameValue(LINE_KIND[key], reading.lines[local][key], other[key], mark))
          disagree(lineField(global, key));
    }
  }
  return out;
}

/** What the other model does not find on the image; null when there is none or it could not read it. */
async function independentLook<T>(image: Uint8Array, options: ReadOptions, paper: "invoice" | "statement", check: (text: string) => T[]) {
  const { independent, signal } = options;
  return independent ? secondReading(() => lookIndependently(independent, image, check, paper, signal), signal) : null;
}
/** What the two readings say the paper is, unless the text the other model copied says something else. */
function notDenied(paper: InvoicePaper, printed: string | null, mark: DecimalMark, total: string | null): InvoicePaper {
  if (printed === null) return paper;
  const seen = paperInText(rowsOf(printed).join("\n"), mark, total);
  const keep = <T extends string>(said: T, other: T) => (other === "unsure" || other === said ? said : ("unsure" as const));
  return { kind: keep(paper.kind, seen.kind), payment: keep(paper.payment, seen.payment) };
}

/** What one reader copied of an invoice, joined from its blocks and before any check. */
export interface InvoiceCopy {
  fields: InvoiceTranscript["fields"];
  supplierGstNumber: string | null;
  /** The block each value was taken from. */
  source: Partial<Record<FieldKey, Block>>;
  lines: { line: InvoiceTranscript["lines"][number]; block: Block; local: number }[];
  blocks: Block[];
  /** What was copied of each block; empty when the copy joins several readings. */
  parts: Map<Block, InvoiceTranscript>;
  /** The copied text of the image blocks that were read outside: their values have to be in it. */
  transcripts: Map<Block, string>;
  mark: DecimalMark;
}

async function readInvoice(
  pages: PdfPage[],
  llm: LlmClient,
  second: SecondReader,
  options: ReadOptions,
): Promise<InvoiceReading> {
  return checkInvoice(pages, await copyInvoice(pages, llm, options), llm, second, options);
}

/** One reading of the whole invoice. `of` are its blocks when they are shared with another reading. */
export async function copyInvoice(
  pages: PdfPage[],
  llm: LlmClient,
  options: ReadOptions,
  of: Block[] = invoiceBlocks(pages, options.blockChars),
): Promise<InvoiceCopy> {
  const blocks = [...of];
  const parts: InvoiceTranscript[] = [];
  let splits = 0;
  const outside = await askOutside(
    blocks.map((block) => ({ key: block, block, header: block.image ? "Page " + block.image.page + "\n" : "" })),
    INVOICE_TASK,
    llm,
    options,
    () => options.onStep?.(1, blocks.length),
  );
  const transcripts = new Map<Block, string>();
  // An answer that does not fit (many short lines) is never kept: its text is read again in two halves.
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    await options.onStep?.(i + 1, blocks.length);
    const asked = outside.get(block);
    const answer = await asked?.answer;
    if (answer) {
      parts.push(answer);
      if (block.text === null) transcripts.set(block, asked!.text);
      continue;
    }
    try {
      parts.push(invoiceFromModel(await extract(
        llm,
        block,
        invoiceModelSchema,
        INVOICE_INSTRUCTION +
          (blocks.length > 1
            ? " This is part " +
              (i + 1) +
              " of " +
              blocks.length +
              " of one invoice. Copy only what is printed in this part: header fields, lines and totals that are not in this part are empty or absent."
            : "") +
          " " +
          PAPER_INSTRUCTION,
        options,
        "off",
        INVOICE_MODEL_SCHEMA,
      )));
      await askApart(llm, block, parts.at(-1)!, options);
    } catch (error) {
      const two = tooLong(error) && block.text !== null && splits < MAX_SPLITS ? halves(block.text) : null;
      if (!two) throw error;
      splits++;
      blocks.splice(i, 1, ...two.map((text) => ({ text, image: null })));
      i--;
    }
  }
  return joinInvoice(pages, blocks, parts, transcripts);
}

const ownModel = z.object({ number: z.string().max(200), date: z.string().max(80), total: z.string().max(80) });
const OWN_SCHEMA = z.toJSONSchema(ownModel.strict(), { target: "draft-7" });
const papersModel = z.object({ papers: z.int().min(0).max(20) });
const PAPERS_SCHEMA = z.toJSONSchema(papersModel.strict(), { target: "draft-7" });
/**
 * Two short questions apart from the reading of an invoice. Said in its own instruction, either of them makes the models
 * read invoices worse: a previous balance as the total, one letter of a supplier (measured). An answer that fails says nothing.
 */
async function askApart(llm: LlmClient, block: Block, part: InvoiceTranscript, options: ReadOptions) {
  const { fields, paper } = part;
  // Asked for "the invoice number", both models leave out the number, the date and the value of a delivery note.
  if (paper.kind !== "invoice" && paper.kind !== "unsure" && !fields.invoiceNumber && !fields.invoiceDate) {
    const own = await secondReading(
      () => extract(llm, block, ownModel, "This paper is not an invoice. Copy its own number (the one that names this paper, not the customer's account), the date it was issued, and the total amount it states. Use an empty string for what is not printed.", options, "off", OWN_SCHEMA),
      options.signal,
    );
    if (own) Object.assign(fields, { invoiceNumber: blank(own.number), invoiceDate: blank(own.date), total: fields.total ?? blank(own.total) });
  }
  // Of two tickets in one photo only one was read, and nothing said so.
  if (block.image && llm.supportsImages) {
    const image = await fitImage(await block.image.render(), 1000);
    const seen = await secondReading(
      async () =>
        llm.completeJson({
          system: READING_SYSTEM + " Say only papers: how many separate papers the picture shows. A paper is a sheet or a ticket of its own, with its own heading and its own total; the parts of one sheet are one paper.",
          user: "Paper image 1", images: [image], parse: papersModel, schema: PAPERS_SCHEMA, maxTokens: 60, thinking: "off", signal: options.signal,
        }),
      options.signal,
    );
    if (seen && seen.papers > 1) part.papers = seen.papers;
  }
}

/** The blocks of one reading as one invoice. Throws when there is nothing in it. */
export function joinInvoice(pages: PdfPage[], blocks: Block[], parts: InvoiceTranscript[], transcripts = new Map<Block, string>()): InvoiceCopy {
  // Amounts are compared the way this document writes them ("1,250.00" or "1.250,00").
  const mark = detectDecimalMark(
    ...pages.map((p) => p.text),
    ...parts.map(amountValues),
  );
  // Header from the first part that prints it, totals from the last one.
  const fields = { ...parts[0].fields };
  const source: InvoiceCopy["source"] = {};
  for (const key of HEADER_FIELDS) {
    const at = parts.findIndex((p) => p.fields[key]);
    if (at >= 0) [fields[key], source[key]] = [parts[at].fields[key], blocks[at]];
  }
  for (const key of TOTAL_FIELDS) {
    const at = parts.findLastIndex((p) => p.fields[key]);
    if (at >= 0) [fields[key], source[key]] = [parts[at].fields[key], blocks[at]];
  }
  const gstAt = parts.findIndex((p) => p.supplierGstNumber);
  const supplierGstNumber = gstAt >= 0 ? parts[gstAt].supplierGstNumber : null;
  if (gstAt >= 0) source.supplierGstNumber = blocks[gstAt];
  const lines = parts.flatMap((p, b) =>
    p.lines.map((line, local) => ({ line, block: blocks[b], local })),
  );
  if (!fields.supplier && !fields.total && !lines.length)
    throw new UnreadableDocumentError();
  return { fields, supplierGstNumber, source, lines, blocks, parts: new Map(blocks.map((block, b) => [block, parts[b]])), transcripts, mark };
}

/** Whether a reading of a photo saw more than one paper in it. */
export const manyPapers = (copy: InvoiceCopy) => [...copy.parts.values()].some(({ papers }) => papers !== undefined);
/** The rows of every page that has text. */
export const sheetsOf = (pages: PdfPage[]): PrintedRow[][] =>
  pages.flatMap((page) => (page.text === null ? [] : [page.rows ? placedRows(page.rows) : printedRows(page.text.split("\n"))]));
/** Nothing, or nothing to pay: what a reader leaves when it did not see the tax. */
const noAmount = (value: string | null, mark: DecimalMark) => !value?.trim() || parseAmount(value, mark) === 0n;

/**
 * The tax the paper prints and nobody read, with the net amount beside it: it goes in the reading when the figures prove
 * it, and with a warning when they do not.
 */
function withPrintedTax(copy: InvoiceCopy, sheets: PrintedRow[][]): { copy: InvoiceCopy; warnings: InvoiceWarning[] } {
  const { fields, mark } = copy;
  const found = noAmount(fields.taxAmount, mark) ? taxPrinted(sheets, fields.total, mark) : null;
  if (!found) return { copy, warnings: [] };
  const from = (value: string) => copy.blocks.findLast((block) => block.text?.includes(value)) ?? copy.blocks.find((block) => block.text !== null);
  const source = { ...copy.source, taxAmount: from(found.tax) };
  // A total copied as the subtotal gives way to the net amount printed with its label.
  const net = found.net !== null && (noAmount(fields.subtotal, mark) || sameValue("amount", fields.subtotal, fields.total, mark)) ? found.net : null;
  if (net !== null) source.subtotal = from(net);
  return {
    copy: { ...copy, source, fields: { ...fields, taxAmount: found.tax, ...(net === null ? {} : { subtotal: net }) } },
    warnings: found.proven ? [] : [{ field: "taxAmount", code: "sum_mismatch" }],
  };
}

/**
 * Every check of a copy against its pages, and the reading that is delivered. With `both`, the copy joins what two
 * different models read and was compared already: the second look is only asked what the paper shows about its payment,
 * and only when both called it unpaid (they do so alike with a part-paid invoice; what is written about a payment is
 * there to copy).
 */
export async function checkInvoice(
  pages: PdfPage[],
  given: InvoiceCopy,
  llm: LlmClient,
  second: SecondReader,
  options: ReadOptions,
  both?: { paper: InvoicePaper; /** One of them saw several papers in one photo. */ papers: boolean; /** The photos copied to be read outside. */ copied: string[] },
): Promise<InvoiceReading> {
  const sheets = sheetsOf(pages);
  const { copy, warnings } = withPrintedTax(given, sheets);
  const { fields, supplierGstNumber, source, lines, blocks, parts, transcripts, mark } = copy;
  const copiedRows = (both?.copied ?? []).flatMap(rowsOf);
  const read = lines.map((l) => l.line);
  /** Whether exact sums tie every line, the subtotal, the tax and the total. */
  const tied = invoiceSumsChecked(fields, read, mark) && !invoiceSumWarnings(fields, read, mark).length;
  // Which checks covered every block (the app may skip the owner's review only on what really ran).
  let confirmed = 0;
  let proven = 0;
  const papers: InvoicePaper[] = [];
  const copied: string[] = [];
  /** What the other model copied of each photo. */
  const looks: string[] = [];
  for (const block of blocks) {
    const mine = (Object.keys(source) as FieldKey[]).filter(
      (k) => source[k] === block,
    );
    const myLines = lines
      .map((l, global) => ({ ...l, global }))
      .filter((l) => l.block === block && l.global < MAX_INVOICE_LINES);
    const printed = block.text ?? transcripts.get(block);
    if (printed !== undefined) {
      const evidence = pageEvidence(printed, mark);
      for (const key of mine.filter((k) => EVIDENCE_FIELDS.includes(k))) {
        const value = key === "supplierGstNumber" ? supplierGstNumber : fields[key];
        if (value && !inEvidence(evidence, FIELD_KIND[key], value))
          warnings.push({ field: key, code: "not_in_document" });
      }
      for (const { line, global } of myLines)
        for (const key of ["net", "gst"] as const) {
          const value = line[key];
          if (value && value.trim() && !inEvidence(evidence, "amount", value))
            warnings.push({ field: lineField(global, key), code: "not_in_document" });
        }
    }
    if (block.text !== null) {
      papers.push(both?.paper ?? parts.get(block)!.paper);
      continue;
    }
    const image = await block.image!.render();
    const check = both && both.paper.payment !== "unpaid" ? null : await secondReading(
      () => second.readInvoice(image, options.signal),
      options.signal,
    );
    const look = await independentLook(image, options, "invoice", (text) =>
      invoiceNotFound(
        text,
        {
          fields: Object.fromEntries(mine.filter((k) => k !== "supplierGstNumber").map((k) => [k, fields[k as keyof typeof fields]])),
          supplierGstNumber: mine.includes("supplierGstNumber") ? supplierGstNumber : null,
        },
        myLines.map(({ line, global }) => ({ line, index: global })),
        mark,
      ),
    );
    // On a photo both readings have to say the same; a check that says nothing confirms nothing.
    const said = !both
      ? check && agreedPaper(parts.get(block)!.paper, check.paper)
      : both.paper.payment === "unpaid"
        ? { ...both.paper, payment: agreedPaper(both.paper, check?.paper).payment }
        : both.paper;
    papers.push(said ? notDenied(said, look?.text ?? null, mark, fields.total) : UNSURE);
    if (look) {
      copied.push(...rowsOf(look.text));
      looks.push(look.text);
      if (!look.missing.length) proven++;
      for (const field of look.missing) warnings.push({ field, code: "readers_disagree" });
    }
    if (!check && !both) {
      warnings.push({ field: "document", code: "readers_disagree" });
      continue;
    }
    confirmed++;
    if (check && !both) warnings.push(
      ...compareInvoice(
        parts.get(block)!,
        check,
        mine,
        myLines.map(({ local, global }) => ({ local, global })),
        mark,
      ),
    );
    // Checks that need no model. A due date before the invoice date cannot be
    // right. On a blurred photo both readings may share the same mistake, so
    // their agreement proves nothing: every value that no sum checks (dates,
    // numbers, names, descriptions, quantities, and the amounts too when the
    // invoice does not add up) is flagged.
    const issued = fields.invoiceDate ? parseDate(fields.invoiceDate) : null;
    const due = fields.dueDate ? parseDate(fields.dueDate) : null;
    if (issued !== null && due !== null && due < issued)
      for (const key of ["invoiceDate", "dueDate"] as const)
        if (mine.includes(key)) warnings.push({ field: key, code: "readers_disagree" });
    if (await blurred(image)) {
      for (const key of mine) {
        const value = key === "supplierGstNumber" ? supplierGstNumber : fields[key];
        if ((FIELD_KIND[key] !== "amount" || !tied) && value?.trim())
          warnings.push({ field: key, code: "readers_disagree" });
      }
      // What every paper has and nobody made out is not "not printed" here (measured: a blurred "£" that neither saw).
      for (const key of ON_EVERY_PAPER) if (!fields[key]?.trim()) warnings.push({ field: key, code: "readers_disagree" });
      for (const { line, global } of myLines) {
        for (const key of ["net", "gst"] as const)
          if ((key === "gst" || !tied) && line[key]?.trim()) warnings.push({ field: lineField(global, key), code: "readers_disagree" });
        if (line.description?.trim()) warnings.push({ field: lineField(global, "description"), code: "readers_disagree" });
        if (line.quantity !== null) warnings.push({ field: lineField(global, "quantity"), code: "readers_disagree" });
      }
    }
  }
  // With a text layer, its printed labels and the model have to say the same.
  const text = pages.flatMap((p) => (p.text === null ? [] : [p.text])).join("\n");
  const looked = joinedPaper(papers);
  const inText = text ? paperInText(text, mark, fields.total) : null;
  let paper = inText ? agreedPaper(looked, inText) : looked;
  // A text without a title of its own, or with two, only takes away "invoice", the one that lets a paper in by itself. What
  // is read as a till receipt, a credit note or a reminder waits all the same, and the person is told what it is.
  if (inText?.kind === "unsure" && looked.kind !== "invoice") paper = { ...paper, kind: looked.kind };
  // The text layer does not have a drawn PAID stamp. Before saying "unpaid" from
  // text, the first and last text pages are looked at; a look that fails confirms nothing.
  if (text && paper.payment === "unpaid" && llm.supportsImages) {
    const withText = pages.filter((p) => p.text !== null);
    const stamps: InvoicePaper[] = [];
    for (const page of new Set([withText[0], withText.at(-1)!])) {
      const look = await secondReading(
        async () => lookAtPaper(llm, await page.render(), READING_SYSTEM, options.signal),
        options.signal,
      );
      stamps.push(look ?? UNSURE);
    }
    const seen = stamps.some((l) => l.payment === "paid") ? "paid" : joinedPaper(stamps).payment;
    paper = { ...paper, payment: seen === paper.payment ? paper.payment : "unsure" };
  }
  // The printed words have the last say, over the whole paper: a page that cannot tell is left out above.
  paper = vetoed(paper, paperVeto([...text.split("\n"), ...copied, ...copiedRows], mark, fields.total));
  // Over a large blank the other model stops copying and leaves out the foot of the page, where a small "Received with
  // thanks" is (measured): before "unpaid" stands on a photo it reads the lower half apart. A look that fails confirms nothing.
  const { independent } = options;
  if (independent && paper.payment === "unpaid")
    for (const block of blocks) {
      if (block.text !== null) continue;
      const foot = (await imageHalves(await block.image!.render(), "rows"))?.[1];
      if (!foot) continue;
      const words: string | null = await secondReading(
        () =>
          independent.readText(foot, options.signal).catch((error: unknown) => {
            // Blank paper is answered with nothing: there is no word of payment on it.
            if (error instanceof LlmError && error.reason === "invalid_answer") return "";
            throw error;
          }),
        options.signal,
      );
      if (words !== null) copied.push(...rowsOf(words));
      paper = words === null ? { ...paper, payment: "unsure" } : vetoed(paper, paperVeto(rowsOf(words), mark, fields.total));
    }
  // The name decides whose cost it is, and the app files it by that name. One that is only in a logo, or that the model
  // completed (the legal name of a trading name), is not proven by the text: it is kept as read, and waits for the owner.
  const supplierDenied = !!fields.supplier?.trim() && source.supplier?.text !== null && !nameInWords(text, fields.supplier);
  if (supplierDenied) warnings.push({ field: "supplier", code: "not_in_document" });
  // Read as pounds, but the paper prints another currency: neither proof says anything of the currency, so neither stands.
  const deniedInText = currencyDenied(fields.currencyReference, text);
  const deniedInImage = currencyDenied(fields.currencyReference, copied.join("\n"));
  if (deniedInText) warnings.push({ field: "currencyReference", code: "not_in_document" });
  if (deniedInImage) warnings.push({ field: "currencyReference", code: "readers_disagree" });
  const denied = deniedInText || deniedInImage;
  // Nor may one that nobody read pass for pounds when another is printed, nor dollars of nobody knows where.
  const unnamed = !fields.currencyReference?.trim() && [text, ...copied, ...copiedRows].some(foreignPrinted);
  if (unnamed || fields.currencyReference === "$") warnings.push({ field: "currencyReference", code: "not_in_document" });
  const rows = [...text.split("\n"), ...copied, ...copiedRows];
  const discounts = discountsPrinted(rows, mark);
  const taxInside = taxInsideLines(fields, read, mark, discounts);
  if (!taxInside) warnings.push(...invoiceSumWarnings(fields, read, mark, discounts));
  // Two invoices in one file: the reading holds one of them, and the other must not be lost. A credit note or a statement
  // of account names other invoices by right.
  const heads = [...parts.values()].map((part) => part.fields);
  // A paper that gives money back asks for none, whatever its title says.
  const total = fields.total?.trim() ? parseAmount(fields.total, mark) : null;
  if (paper.kind === "invoice" && total !== null && total < 0n) paper = { ...paper, kind: "unsure" };
  // On an account of invoices, an amount taken off is a payment or a credit already made.
  if (paper.kind === "other" && paper.payment === "unpaid" && read.some(({ net }) => (net?.trim() ? (parseAmount(net, mark) ?? 0n) < 0n : false))) paper = { ...paper, payment: "unsure" };
  const [seen, sent] = [looks, both?.copied ?? []].map((copies) => copies.map((copy) => printedRows(rowsOf(copy))));
  const several =
    invoiceNumbersPrinted([...sheets, ...seen, ...sent]).length > 1 ||
    // Two copies of one photo are not two papers: each set of pages apart.
    [seen, sent].some((copies) => totalsOfSeveral([...sheets, ...copies], mark)) ||
    differentInvoices(heads, mark);
  // Two tickets on a table are two costs, whatever they are.
  if (((paper.kind === "invoice" || paper.kind === "unsure") && several) || (both ? both.papers : manyPapers(copy)))
    warnings.push({ field: "document", code: "several_invoices" });
  // What the paper labels, against two readers that may take the wrong one alike.
  if (paper.kind === "invoice" || paper.kind === "unsure") {
    if (numberDenied(sheets, fields.invoiceNumber)) warnings.push({ field: "invoiceNumber", code: "readers_disagree" });
    if (gstNumberDenied(sheets, supplierGstNumber)) warnings.push({ field: "supplierGstNumber", code: "readers_disagree" });
    for (const field of [...datesDenied(sheets, fields), ...linesDenied(sheets, lines.slice(0, MAX_INVOICE_LINES).map(({ line }) => line), mark)])
      warnings.push({ field, code: "readers_disagree" });
    if (supplierIsCustomer(sheets, fields.supplier)) warnings.push({ field: "supplier", code: "readers_disagree" });
    // A photo has no text to look for the tax in. Who prints a tax number charges tax, or says it is nothing: with neither
    // read, the foot of the paper may be out of the picture, and the lines would tie with what is seen.
    if (paper.kind === "invoice" && supplierGstNumber?.trim() && !fields.taxAmount?.trim() && blocks.some(({ text }) => text === null)) warnings.push({ field: "taxAmount", code: "not_in_document" });
  }
  // More lines than the contract keeps, a list that stopped at the limit short of the subtotal, or a file without all the
  // pages it counts: any way the owner must know lines are missing.
  const cut = read.length > MAX_INVOICE_LINES || linesCutAtLimit(fields, read, mark) || pagesMissing([...sheets, ...seen, ...sent], pages.length, pages.at(-1)!.text === null ? seen.at(-1) : sheets.at(-1));
  if (cut) warnings.push({ field: "lines", code: "too_many_lines" });

  // A quote or a delivery note is not due on any day: "valid until" is not a date to pay by.
  const day = (key: "invoiceDate" | "dueDate") => {
    const value = fields[key];
    // "On receipt" is not a date.
    if (!value?.trim() || (key === "dueDate" && (paper.kind === "other" || !/\d/.test(value)))) return null;
    const known = dateForTheApp(value);
    if (known === null) warnings.push({ field: key, code: "not_in_document" });
    return known ?? value;
  };
  const dates = { invoiceDate: day("invoiceDate"), dueDate: day("dueDate") };

  // The app keeps the amounts of the lines as plain figures and takes "1,250.00" or "£140.00" for nothing (a line of 0.00).
  // One in another currency goes as it is printed: its sign is what tells the app.
  const plain = (value: string | null) => (value?.trim() && !foreignPrinted(value) ? (canonicalAmount(value, mark) ?? value) : value);

  return invoiceReadingSchema.parse({
    fields: { ...fields, ...dates },
    supplierGstNumber,
    lines: lines.slice(0, MAX_INVOICE_LINES).map(({ line }) => ({ ...line, net: plain(line.net), gst: plain(line.gst) })),
    textLayer: pages.every((p) => p.text !== null),
    warnings: capInvoiceWarnings(dates.dueDate === null ? warnings.filter(({ field, code }) => field !== "dueDate" || (code === "readers_disagree" && paper.kind !== "other")) : warnings),
    checks: {
      evidence: !denied && !supplierDenied && blocks.every((block) => block.text !== null),
      secondReader: blocks.every((block) => block.text === null) && confirmed === blocks.length,
      sums: !cut && !taxInside && invoiceSumsChecked(fields, read, mark),
    },
    paper,
    // Only said when there is another model to say it and an image for it to read.
    ...(options.independent && blocks.some((block) => block.text === null)
      ? { independentReading: !denied && proven === blocks.filter((block) => block.text === null).length }
      : {}),
  });
}

// -------------------------------------------------------------- statements

/** Unique, ordered by page, then line (the page itself first), then code; cut at the cap. */
export function capStatementWarnings(warnings: StatementWarning[]) {
  const seen = new Set<string>();
  return warnings
    .filter((w) => {
      const key = w.page + ":" + w.line + ":" + w.code;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort(
      (a, b) =>
        a.page - b.page ||
        (a.line ?? -1) - (b.line ?? -1) ||
        STATEMENT_WARNING_CODES.indexOf(a.code) -
          STATEMENT_WARNING_CODES.indexOf(b.code),
    )
    .slice(0, MAX_STATEMENT_WARNINGS);
}

function compareStatementPage(
  page: StatementPart["pages"][number],
  check: StatementPageCheck,
  mark: DecimalMark,
): (number | null)[] {
  const out: (number | null)[] = [];
  for (const key of ["openingBalance", "closingBalance"] as const)
    if (key in check && !sameValue("amount", page[key], check[key], mark))
      out.push(null);
  if (!check.lines) return out;
  // It may list the opening and closing balance rows too (see withoutBalanceRows); it does not say their text.
  const rows = check.lines.filter(
    (l) => l.amount === undefined || l.amount.trim() || ![page.openingBalance, page.closingBalance].some((v) => v.trim() && sameValue("amount", v, l.balance, mark)),
  );
  if (rows.length !== page.lines.length) out.push(null);
  page.lines.forEach((line, i) => {
    const other = rows[i];
    if (!other) return;
    const kinds = {
      date: "date",
      description: "text",
      amount: "amount",
      balance: "amount",
    } as const;
    for (const key of Object.keys(kinds) as (keyof typeof kinds)[])
      if (key in other && !sameValue(kinds[key], line[key], other[key], mark)) {
        out.push(i);
        return;
      }
  });
  return out;
}

const PAGE_INSTRUCTION =
  "Read one bank statement page. Return exactly one pages entry. Copy all movement rows, negative for money out. Missing strings are empty. Do not include balance rows as transactions.";
const REREAD_INSTRUCTION =
  " A first reading of this page did not match the page: read every row and balance again, carefully, exactly as printed.";
const HALF_INSTRUCTION =
  " This is only a piece of the page: copy what is printed in it. An opening or closing balance that is not printed in this piece is empty.";
/** The same question for Codex, one page at a time. */
const STATEMENT_TASK: DocumentTask<StatementPart> = {
  kind: "statement",
  instruction: READING_SYSTEM + " " + PAGE_INSTRUCTION,
  schema: z.toJSONSchema(statementTranscriptSchema, { target: "draft-7" }),
  parse: {
    parse(value) {
      const part = statementTranscriptSchema.parse(value);
      if (part.pages.length !== 1) throw new LlmError("invalid_answer");
      return withoutBalanceRows(part);
    },
  },
};
/** One page read in two pieces: it opens where the first one does and closes where the last one does. */
function joinHalves(first: StatementPart, last: StatementPart): StatementPart {
  const [a, b] = [first.pages[0], last.pages[0]];
  return {
    bankName: first.bankName || last.bankName,
    accountNumber: first.accountNumber || last.accountNumber,
    periodStart: first.periodStart || last.periodStart,
    periodEnd: first.periodEnd || last.periodEnd,
    openingBalance: first.openingBalance || a.openingBalance,
    closingBalance: last.closingBalance || b.closingBalance,
    pages: [{ page: a.page, openingBalance: a.openingBalance, closingBalance: b.closingBalance, lines: [...a.lines, ...b.lines] }],
  };
}
const HEADER_INSTRUCTION =
  "This is the top of a bank statement without its movements. Copy the bank's name, the account number and the statement period's first and last dates, exactly as printed. Missing strings are empty.";
const statementHeaderSchema = z.strictObject({
  bankName: z.string().max(200),
  accountNumber: z.string().max(60),
  periodStart: z.string().max(40),
  periodEnd: z.string().max(40),
});
type StatementHeader = z.infer<typeof statementHeaderSchema>;

/**
 * When the movements were read from the page layout, the model is only asked
 * for what the layout cannot say (the bank's name, and the account number or
 * period when they were not found): one short call on page 1 without its
 * table. A failed call leaves those values empty.
 */
async function readStatementHeader(
  llm: LlmClient,
  layout: StatementLayout,
  options: ReadOptions,
): Promise<StatementHeader | null> {
  if (!layout.headerText.trim()) return null;
  try {
    return await extract(
      llm,
      { text: "Page 1\n" + layout.headerText, image: null },
      statementHeaderSchema,
      HEADER_INSTRUCTION,
      options,
      "off",
      undefined,
      400,
    );
  } catch (error) {
    options.signal?.throwIfAborted();
    if (error instanceof LlmError) return null;
    throw error;
  }
}

const pence = (value: string | null | undefined, mark: DecimalMark) =>
  value?.trim() ? parseAmount(value, mark) : null;

/**
 * The account summary against the movements read: opening balance = page 1's
 * brought forward, closing balance = the last page's carried forward, money
 * in = sum of positive movements, money out = sum of negative ones. Returns
 * whether each one disagrees.
 */
export function summaryMismatches(
  summary: NonNullable<StatementLayout["summary"]>,
  pages: StatementPart["pages"],
  mark: DecimalMark = ".",
) {
  let paidIn = 0n;
  let paidOut = 0n;
  for (const line of pages.flatMap((p) => p.lines)) {
    const value = pence(line.amount, mark);
    if (value === null) continue;
    if (value > 0n) paidIn += value;
    else paidOut -= value;
  }
  const abs = (v: bigint) => (v < 0n ? -v : v);
  const differs = (printed: string | null, read: bigint | null, absolute = false) => {
    const value = pence(printed, mark);
    if (value === null) return false;
    return read === null || (absolute ? abs(value) !== abs(read) : value !== read);
  };
  return {
    opening: differs(summary.opening, pence(pages[0]?.openingBalance, mark)),
    closing: differs(summary.closing, pence(pages.at(-1)?.closingBalance, mark)),
    paidIn: differs(summary.paidIn, paidIn, true),
    paidOut: differs(summary.paidOut, paidOut, true),
  };
}

/**
 * Pages whose movement table the layout reader understands (separate money
 * out / money in columns, see statement-layouts.ts) are taken from the PDF
 * text without the model, page by page: a page it does not understand is read
 * by the model on its own and the others keep their reading. Every other page
 * takes one model call; the balances still have to run on from page to page. A model page
 * that only fails because of signs is fixed from its printed balances
 * (repairSignsFromBalances). A model page whose values are not on it or whose
 * balance still does not tie is read once more with low thinking, up to
 * REREAD_MAX_TOKENS, and whichever of the two has fewer findings is kept: the
 * first when they have as many, or when the second fails.
 * What still does not match becomes a warning; the document is only rejected
 * when it cannot be read at all.
 */
/** What only the statement of a credit card prints. */
const CARD = /\bcredit card (?:statement|account|number)\b|\bcard statement\b|\bcredit limit\b|\bminimum payment\b|\bextracto de (?:la )?tarjeta\b/i;

async function readStatement(
  pages: PdfPage[],
  llm: LlmClient,
  second: SecondReader,
  options: ReadOptions,
): Promise<StatementReadingOutput> {
  let merged: StatementPart | undefined;
  const warnings: StatementWarning[] = [];
  const add = (page: number, line: number | null, code: StatementWarning["code"]) =>
    warnings.push({ page, line, code });
  let previousClosing: string | null = null;
  // The document's decimal mark: from its text, or from the first image page read.
  let mark: DecimalMark | null = pages.some((p) => p.text !== null)
    ? detectDecimalMark(...pages.map((p) => p.text))
    : null;
  const layout = readStatementLayout(pages);
  const header = layout ? await readStatementHeader(llm, layout, options) : null;
  /** A page as its layout says it; null when it was not understood. */
  const fromTable = (index: number) => {
    const table = layout?.pages[index];
    if (!table) return null;
    const part: StatementPart = {
      bankName: "",
      accountNumber: "",
      periodStart: "",
      periodEnd: "",
      openingBalance: table.openingBalance,
      closingBalance: table.closingBalance,
      pages: [{ page: 1, ...structuredClone(table) }],
    };
    // The layout reads amounts written in pounds and pence only. The first
    // movements of a page that opens in the middle of a day carry a date
    // printed on an earlier page: their evidence is that page.
    const carried = layout!.carried[index];
    const checked = checkStatementPage(part, pages[index].text, {
      mark: ".",
      carried: carried && { lines: carried.lines, text: pages[carried.from].text },
    });
    return { part, checked };
  };
  // Outside only what the page layout does not already tie to the penny.
  const outside = await askOutside(
    pages.flatMap((page, index) =>
      layout?.skip[index] || layout?.held[index] || fromTable(index)?.checked.issues.length === 0
        ? []
        : [
            {
              key: index,
              block: page.text === null ? { text: null, image: page } : { text: "Page " + page.page + "\n" + page.text, image: null },
              header: "Page " + page.page + "\n",
            },
          ],
    ),
    STATEMENT_TASK,
    llm,
    options,
    () => options.onStep?.(pages[0].page, pages.length),
  );
  const heldPages = new Set<number>();
  /** The pages (index) whose movements were kept as their layout says. */
  const fromTables = new Set<number>();
  // Whether every value so far was found in its page's text layer or, on an image, in what another model copied.
  let proven = true;
  /** The text of each page: the PDF's own or, of an image, what another model copied. */
  const printed = new Map(pages.map(({ page: number, text }) => [number, text]));
  let splits = 0;
  for (const [index, page] of pages.entries()) {
    await options.onStep?.(page.page, pages.length);
    // A page without a table whose neighbours' balances tie without it (see
    // statement-layouts.ts) has no movements: it adds no lines and no warning.
    if (layout?.skip[index]) continue;
    // A page without a table in a document whose tables were read from their
    // layout is not a statement page to copy movements from: asked to, the
    // model makes them up from prose (measured: 20 invented rows from two
    // columns of terms). It comes back without movements and with a warning
    // for the owner to look at.
    const held = layout?.held[index];
    if (held) {
      add(page.page, null, held === "break" ? "balance_mismatch" : "not_in_document");
      heldPages.add(page.page);
      proven = false;
      const current = { page: page.page, openingBalance: "", closingBalance: "", lines: [] };
      if (merged) merged.pages.push(current);
      else
        merged = {
          bankName: "",
          accountNumber: "",
          periodStart: "",
          periodEnd: "",
          openingBalance: "",
          closingBalance: "",
          pages: [current],
        };
      continue;
    }
    const block =
      page.text === null
        ? { text: null, image: page }
        : { text: "Page " + page.page + "\n" + page.text, image: null };
    const readPart = async (piece: typeof block, again: boolean, half: string) => {
      const part = await extract(
        llm,
        piece,
        statementTranscriptSchema,
        PAGE_INSTRUCTION + half + (again ? REREAD_INSTRUCTION : ""),
        options,
        again ? "low" : "off",
        undefined,
        again ? REREAD_MAX_TOKENS : undefined,
      );
      // An empty or malformed answer is not a reading of the page.
      if (part.pages.length !== 1) throw new UnreadableDocumentError();
      return withoutBalanceRows(part);
    };
    // A page of text whose answer does not fit is read in two halves (and those again, within
    // MAX_SPLITS); an image cannot be, and fails as cut off for a person to look at.
    const readPiece = async (piece: typeof block, half: string): Promise<StatementPart> => {
      try {
        return await readPart(piece, false, half);
      } catch (error) {
        const two = tooLong(error) && piece.text !== null && splits < MAX_SPLITS ? halves(piece.text) : null;
        if (!two) throw error;
        splits++;
        const first = await readPiece({ text: two[0], image: null }, HALF_INSTRUCTION);
        const last = await readPiece({ text: two[1], image: null }, HALF_INSTRUCTION);
        return joinHalves(first, last);
      }
    };
    const read = (again: boolean) => (again ? readPart(block, true, "") : readPiece(block, ""));
    const table = fromTable(index);
    let fromLayout = table !== null;
    let part: StatementPart;
    let checked: ReturnType<typeof checkStatementPage>;
    /** Checks a page read by a model; one that only fails because of signs is fixed from its own balances. */
    const check = (read: StatementPart) => {
      mark ??= detectDecimalMark(
        [read.openingBalance, read.closingBalance, ...read.pages[0].lines.flatMap((l) => [l.amount, l.balance])].join("\n"),
      );
      const found = checkStatementPage(read, page.text, { mark });
      return found.issues.length && !found.fromText && repairSignsFromBalances(read.pages[0], mark)
        ? checkStatementPage(read, page.text, { mark })
        : found;
    };
    const asked = outside.get(index);
    const answer = await asked?.answer;
    /** The text an image page was copied to, when the reading kept came from it. */
    let transcript: string | null = null;
    if (answer) {
      part = answer;
      checked = check(part);
      if (page.text === null) transcript = asked!.text;
      if (checked.issues.length && !checked.fromText) {
        // It does not tie: what this PC reads of the page is kept only if it ties better.
        const local =
          table ??
          (await read(false)
            .then((own) => ({ part: own, checked: check(own) }))
            .catch((error: unknown) => {
              options.signal?.throwIfAborted();
              if (error instanceof LlmError || error instanceof UnreadableDocumentError) return null;
              throw error;
            }));
        if (local && local.checked.issues.length < checked.issues.length) {
          ({ part, checked } = local);
          transcript = null;
        } else fromLayout = false;
      } else fromLayout = false;
    } else if (table) {
      mark ??= ".";
      ({ part, checked } = table);
    } else {
      part = await read(false);
      checked = check(part);
      if (checked.issues.length && !checked.fromText) {
        // Whoever waits for an answer goes in between.
        await options.onStep?.(page.page, pages.length);
        // A second reading that fails (cut off, malformed) or is no better leaves
        // the first one and its warnings: the owner still gets the page, flagged.
        const again = await read(true).catch((error) => {
          options.signal?.throwIfAborted();
          if (error instanceof LlmError || error instanceof UnreadableDocumentError) return null;
          throw error;
        });
        const other = again && check(again);
        if (other && other.issues.length < checked.issues.length) [part, checked] = [again, other];
      }
    }
    mark ??= ".";
    if (fromLayout) fromTables.add(index);
    // Not one of the model's movement amounts is printed on the page: what
    // it returned is not a reading of this page. Its rows and balances are
    // dropped and the page keeps one warning for the owner.
    if (!fromLayout && page.text !== null && !checked.fromText && inventedPage(part.pages[0], page.text, mark)) {
      part.pages[0] = { ...part.pages[0], openingBalance: "", closingBalance: "", lines: [] };
      part.openingBalance = part.closingBalance = "";
      checked = { issues: [{ line: null, code: "not_in_document" }], fromText: false };
    }
    for (const issue of checked.issues) add(page.page, issue.line, issue.code);
    const current = { ...part.pages[0], page: page.page };

    if (page.text !== null) {
      const evidence = pageEvidence(page.text, mark);
      if (part.accountNumber.trim() && !identifierInEvidence(evidence, part.accountNumber))
        add(page.page, null, "not_in_document");
      for (const date of [part.periodStart, part.periodEnd])
        if (date.trim() && !dateInEvidence(evidence, date))
          add(page.page, null, "not_in_document");
      // Rows the model copied are proven when each is found whole in one printed row; those taken from the layout are the text.
      if (!fromLayout && !checked.fromText && statementNotFound(page.text, current, part, mark).length) proven = false;
      if (part.bankName && !namePrinted(page.text, part.bankName)) proven = false;
    } else {
      if (transcript !== null) for (const line of notInTranscript(transcript, current, part, mark)) add(page.page, line, "not_in_document");
      const image = await page.render();
      const again = await secondReading(
        () => second.readStatementPage(image, options.signal),
        options.signal,
      );
      if (!again) add(page.page, null, "readers_disagree");
      else
        for (const line of compareStatementPage(current, again, mark))
          add(page.page, line, "readers_disagree");
      const at = mark;
      const header = part;
      const look = await independentLook(image, options, "statement", (text) => statementNotFound(text, current, header, at));
      for (const line of look?.missing ?? []) add(page.page, line, "readers_disagree");
      if (look?.missing.length !== 0) proven = false;
      if (look) printed.set(page.page, look.text);
      // Without the model: line dates that do not fit the others; and a
      // blurred photo, where both readings may share the same mistake, is
      // flagged as a whole (its balances are still checked).
      const dates = current.lines.map((l) => l.date);
      for (const line of incoherentDates(dates, part.periodStart || merged?.periodStart, part.periodEnd || merged?.periodEnd))
        add(page.page, line, "readers_disagree");
      if (await blurred(image)) add(page.page, null, "readers_disagree");
    }

    // A sign that no printed balance checks is not proven. In a single column it is all there is to tell money in from money
    // out, and some banks print none: the owner looks at those (below, unless the printed totals check them all).
    if (!table && uncheckedSigns(current, previousClosing ?? "", mark).length) proven = false;
    // Continuity: a page opens where the previous one closed.
    if (
      previousClosing !== null &&
      current.openingBalance.trim() &&
      parseAmount(current.openingBalance, mark) !== parseAmount(previousClosing, mark)
    )
      add(page.page, null, "balance_mismatch");
    if (current.closingBalance.trim()) previousClosing = current.closingBalance;
    else if (current.lines.length) previousClosing = null;

    if (!merged) {
      merged = { ...part, pages: [current] };
      continue;
    }
    if (
      merged.accountNumber &&
      part.accountNumber &&
      normaliseIdentifier(merged.accountNumber) !==
        normaliseIdentifier(part.accountNumber)
    )
      throw new UnreadableDocumentError();
    merged.accountNumber ||= part.accountNumber;
    merged.bankName ||= part.bankName;
    merged.periodStart ||= part.periodStart;
    merged.periodEnd = part.periodEnd || merged.periodEnd;
    merged.closingBalance = part.closingBalance || current.closingBalance;
    merged.pages.push(current);
  }
  if (!merged || !merged.pages.some((page) => page.lines.length))
    throw new UnreadableDocumentError();
  if (layout) {
    let totalled = false;
    mark ??= ".";
    // Values found in the layout come from the text itself; those the model
    // gave for the header are checked against page 1 like any other.
    const page1 = pages[0].text;
    const evidence = page1 !== null ? pageEvidence(page1, mark) : null;
    const fromModel = (value: string | undefined, kind: "identifier" | "date") => {
      if (!value?.trim()) return "";
      if (
        evidence &&
        !(kind === "identifier" ? identifierInEvidence(evidence, value) : dateInEvidence(evidence, value))
      )
        add(pages[0].page, null, "not_in_document");
      return value;
    };
    merged.bankName ||= header?.bankName.trim() ?? "";
    if (merged.bankName && page1 !== null && !namePrinted(page1, merged.bankName)) proven = false;
    merged.accountNumber =
      layout.accountNumber || merged.accountNumber || fromModel(header?.accountNumber, "identifier");
    if (layout.periodStart) {
      merged.periodStart = layout.periodStart;
      merged.periodEnd = layout.periodEnd;
    } else {
      merged.periodStart ||= fromModel(header?.periodStart, "date");
      merged.periodEnd ||= fromModel(header?.periodEnd, "date");
    }
    const { summary } = layout;
    if (summary) {
      merged.openingBalance = summary.opening ?? merged.openingBalance;
      merged.closingBalance = summary.closing ?? merged.closingBalance;
      // A held page has its own warning; the summary is compared with the rest.
      const counted = merged.pages.filter((p) => !heldPages.has(p.page));
      const wrong = summaryMismatches(summary, counted, mark);
      if (wrong.opening || wrong.paidIn || wrong.paidOut)
        add(summary.page, null, "balance_mismatch");
      if (wrong.closing) add((counted.at(-1) ?? merged.pages.at(-1)!).page, null, "balance_mismatch");
      totalled = !!summary.paidIn && !!summary.paidOut && !Object.values(wrong).some(Boolean);
    }
    if (!totalled)
      for (const [index, lines] of layout.unchecked.entries())
        for (const line of fromTables.has(index) ? lines : []) {
          add(pages[index].page, line, "balance_mismatch");
          proven = false;
        }
  }
  // On a card the balance is what is owed: a purchase adds to it and ties as money in.
  if ([...printed.values()].some((text) => text && CARD.test(text))) {
    add(merged.pages[0].page, null, "balance_mismatch");
    proven = false;
  }
  for (const { page, line } of inheritDates(merged.pages, printed, heldPages, mark ?? "."))
    add(page, line, "not_in_document");
  // A value that is not on its page is never proven, whatever else was.
  if (warnings.some((w) => w.code === "not_in_document")) proven = false;
  const allText = pages.every((page) => page.text !== null);
  return statementReadingSchema.parse({
    ...forTheApp(merged, mark ?? "."),
    warnings: capStatementWarnings(warnings),
    textEvidence: proven && allText,
    ...(options.independent && !allText ? { independentReading: proven } : {}),
  });
}

/** The date a printed cell opens with, or null. */
function dateAtStart(cell: string, whole: boolean): string | null {
  const words = cell.trim().split(/\s+/);
  for (let n = Math.min(words.length, 5); n > 0; n--) {
    const text = words.slice(0, n).join(" ");
    if (parseDate(text) ?? parseMonthDay(text)) return whole && n < words.length ? null : text;
  }
  return null;
}

/**
 * Many banks print the day only beside its first movement, and a model copies nothing for the rest (measured: 23 empty dates
 * in a statement, without a word). They take the day above, also from the page before: in silence only when the text of the
 * page shows that nothing is printed there, from the row of the movement before it to its own. Where that cannot be shown
 * the day above is a proposal, and where another day opens one of those rows there is none. Returns the movements to flag.
 */
export function inheritDates(
  read: StatementPart["pages"],
  texts: Map<number, string | null>,
  held: ReadonlySet<number>,
  mark: DecimalMark,
): { page: number; line: number }[] {
  const flagged: { page: number; line: number }[] = [];
  let above = "";
  for (const page of read) {
    // Nobody knows which days a page that was not read holds.
    if (held.has(page.page)) above = "";
    if (page.lines.every((line) => line.date.trim())) {
      above = page.lines.at(-1)?.date ?? above;
      continue;
    }
    const rows = rowsOf(texts.get(page.page) ?? "");
    const amounts = rows.map((row) => pageEvidence(row, mark).amounts);
    const prints = (row: number, value: string) => {
      const pence = parseAmount(value, mark);
      return pence !== null && amounts[row].has(pence < 0n ? -pence : pence);
    };
    /** The last row known to be of what comes before; at first, the heading of the table. */
    let last = rows.findIndex((row) => /\b(?:date|fecha)\b/i.test(row) && !/\d/.test(row));
    let sure = last >= 0;
    page.lines.forEach((line, i) => {
      const at = rows.findIndex((_, r) => r > last && prints(r, line.amount) && (!line.balance.trim() || prints(r, line.balance)));
      const between = sure && at >= 0 ? rows.slice(last + 1, at + 1) : null;
      // A row that is not found is one of those up to the next that is, and they are looked at with it.
      if (at >= 0) [last, sure] = [at, true];
      if (line.date.trim()) return void (above = line.date);
      const isOther = (text: string) => {
        const { dates, monthDays } = pageEvidence(text, mark);
        return !above || !onlyDate(dates, monthDays, above);
      };
      const opens = between?.some((row) => row.split(/ {3,}/).some((cell, c) => {
        const date = dateAtStart(cell, c > 0);
        return date !== null && isOther(date);
      }));
      if (above && !opens) line.date = above;
      const { dates, monthDays } = pageEvidence(between?.join("\n") ?? "", mark);
      if (!line.date || !between || !onlyDate(dates, monthDays, above)) flagged.push({ page: page.page, line: i });
    });
  }
  return flagged;
}
/** Whether every date found is this one. */
function onlyDate(dates: Set<string>, monthDays: Set<string>, date: string) {
  const full = parseDate(date);
  const day = full?.slice(5) ?? parseMonthDay(date);
  return [...dates].every((d) => (full ? d === full : d.slice(5) === day)) && [...monthDays].every((d) => d === day);
}

/** What was read outside of an image page and is not in the text it was read from: the line, or null for the page itself. */
function notInTranscript(text: string, page: StatementPart["pages"][number], header: StatementPart, mark: DecimalMark): (number | null)[] {
  const evidence = pageEvidence(text, mark);
  const amount = (value: string) => !value.trim() || amountInEvidence(evidence, value);
  const date = (value: string) => !value.trim() || dateInEvidence(evidence, value);
  const out: (number | null)[] = page.lines.flatMap((l, i) => (amount(l.amount) && amount(l.balance) && date(l.date) ? [] : [i]));
  const head =
    amount(page.openingBalance) &&
    amount(page.closingBalance) &&
    date(header.periodStart) &&
    date(header.periodEnd) &&
    (!header.accountNumber.trim() || identifierInEvidence(evidence, header.accountNumber));
  return head ? out : [null, ...out];
}

/** Whether a page read by the model has movements and none of their amounts is printed on it. */
function inventedPage(page: StatementPart["pages"][number], text: string, mark: DecimalMark) {
  if (!page.lines.length) return false;
  const evidence = pageEvidence(text, mark);
  return page.lines.every((l) => !l.amount.trim() || !amountInEvidence(evidence, l.amount));
}

/**
 * Values as the app takes them, once every check against the page is done:
 * dates as YYYY-MM-DD (the period's and each movement's) and amounts as plain
 * decimals with a dot ("-1234.50"), without thousands separators, currency or
 * markers; the app reads "2,542.67" as no amount at all. A date printed without
 * a year takes the period end's (or the year before, for a date after it). A
 * value that cannot be told is left as printed, for the app to flag.
 */
export function forTheApp(reading: StatementPart, mark: DecimalMark = "."): StatementPart {
  const end = isoDate(reading.periodEnd);
  const start = isoDate(reading.periodStart, end);
  const amount = (value: string) => (value.trim() ? (canonicalAmount(value, mark) ?? value) : value);
  return {
    ...reading,
    periodStart: start ?? reading.periodStart,
    periodEnd: end ?? reading.periodEnd,
    openingBalance: amount(reading.openingBalance),
    closingBalance: amount(reading.closingBalance),
    pages: reading.pages.map((page) => ({
      ...page,
      openingBalance: amount(page.openingBalance),
      closingBalance: amount(page.closingBalance),
      lines: page.lines.map((line) => ({
        ...line,
        date: line.date.trim() ? (isoDate(line.date, end) ?? line.date) : line.date,
        amount: amount(line.amount),
        balance: amount(line.balance),
      })),
    })),
  };
}
