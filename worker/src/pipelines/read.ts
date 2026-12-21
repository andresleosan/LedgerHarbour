import { z } from "zod";
import {
  invoiceReadingSchema,
  statementReadingSchema,
  type InvoiceReading,
  type InvoiceWarning,
  type StatementReadingOutput,
  type StatementWarning,
  INVOICE_WARNING_CODES,
  STATEMENT_WARNING_CODES,
} from "../contract.ts";
import { fitImage } from "../documents/image.ts";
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
  type StatementPart,
} from "./balances.ts";
import {
  inEvidence,
  normaliseIdentifier,
  pageEvidence,
  parseAmount,
  sameValue,
  identifierInEvidence,
  dateInEvidence,
  detectDecimalMark,
  type DecimalMark,
  type ValueKind,
} from "./evidence.ts";
import {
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
/** Page text per call. The model has 8192 tokens of context and answers in up to 4096. */
export const BLOCK_CHARS = 6000;
const MAX_TOKENS = 4096;

// The model transcribes; warnings are the reader's own findings, never the model's.
// One call may return more lines than the contract keeps, so the cap is visible.
const invoiceTranscriptSchema = invoiceReadingSchema
  .omit({ warnings: true, textLayer: true })
  .extend({
    lines: z.array(invoiceReadingSchema.shape.lines.element).max(100),
  });
type InvoiceTranscript = z.infer<typeof invoiceTranscriptSchema>;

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
  invoiceAnswer((max) => z.string().max(max)).strict(),
  { target: "draft-7" },
);
/** Read back: a null (from another engine or a simulation) means not printed, like "". */
const invoiceModelSchema = invoiceAnswer((max) => z.string().max(max).nullable());
const blank = (value: string | null) => (value?.trim() ? value : null);
function invoiceFromModel(
  answer: z.infer<typeof invoiceModelSchema>,
): InvoiceTranscript {
  return invoiceTranscriptSchema.parse({
    fields: Object.fromEntries(
      Object.entries(answer.fields).map(([k, v]) => [k, blank(v)]),
    ),
    supplierGstNumber: blank(answer.supplierGstNumber),
    lines: answer.lines.map((l) => ({
      description: blank(l.description),
      quantity: l.quantity,
      net: blank(l.net),
      gst: blank(l.gst),
    })),
  });
}
const statementTranscriptSchema = statementReadingSchema.omit({
  warnings: true,
});
const INVOICE_INSTRUCTION =
  "Extract this invoice. Use an empty string for a value that is not printed. Copy individual goods or services, excluding tax and total rows; a line's net is the amount printed on that line.";

async function extract<T>(
  llm: LlmClient,
  block: { text: string | null; image: PdfPage | null },
  parse: z.ZodType<T>,
  instruction: string,
  options: ReadOptions,
  thinking: "off" | "low" = "off",
  schema: Record<string, unknown> = z.toJSONSchema(parse, { target: "draft-7" }),
) {
  options.signal?.throwIfAborted();
  const images = block.image ? [await block.image.render()] : [];
  return llm.completeJson({
    system: READING_SYSTEM + " " + instruction,
    user: block.text ?? "Page " + block.image!.page + " = image 1",
    images,
    parse,
    schema,
    maxTokens: MAX_TOKENS,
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

export async function readDocument(
  kind: Reading["kind"],
  file: JobFile,
  llm: LlmClient,
  options: ReadOptions = {},
): Promise<Reading> {
  if (!file.bytes.length || file.bytes.length > 10 * 1024 * 1024)
    throw new UnreadableDocumentError();
  const loaded: PdfPage[] =
    file.mimeType === "application/pdf"
      ? await loadPdf(file.bytes)
      : [{ page: 1, text: null, render: () => fitImage(file.bytes) }];
  // An image page is rendered once and shared by the reading and its check.
  const pages = loaded.map((p) => {
    let image: Promise<Uint8Array> | undefined;
    return { ...p, render: () => (image ??= p.render()) };
  });
  // Without a text layer and without vision nothing on the page can be read.
  if (pages.some((p) => p.text === null) && !llm.supportsImages)
    throw new UnreadableDocumentError();
  const second = options.secondReader ?? modelSecondReader(llm);
  if (kind === "invoice_read")
    return { kind, output: await readInvoice(pages, llm, second, options) };
  return { kind, output: await readStatement(pages, llm, second, options) };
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
const HEADER_FIELDS = [
  "supplier",
  "invoiceNumber",
  "invoiceDate",
  "dueDate",
  "currencyReference",
] as const;
const TOTAL_FIELDS = ["subtotal", "taxAmount", "total"] as const;
type FieldKey =
  | (typeof HEADER_FIELDS)[number]
  | (typeof TOTAL_FIELDS)[number]
  | "supplierGstNumber";
const FIELD_KIND: Record<FieldKey, ValueKind> = {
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
/** Only these are checked against the page: amounts, dates and numbers. */
const EVIDENCE_FIELDS: FieldKey[] = [
  "invoiceNumber",
  "invoiceDate",
  "dueDate",
  "subtotal",
  "taxAmount",
  "total",
  "supplierGstNumber",
];
const LINE_KIND = {
  description: "text",
  quantity: "number",
  net: "amount",
  gst: "amount",
} as const;

interface Block {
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

function lineField(i: number, key: string) {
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

/** Exact sums in pence: subtotal + tax = total, and lines = subtotal (or total when there is neither subtotal nor tax). */
export function invoiceSumWarnings(
  fields: Pick<InvoiceReading["fields"], "subtotal" | "taxAmount" | "total">,
  lines: { net: string | null }[],
  mark: DecimalMark = ".",
): InvoiceWarning[] {
  const amount = (v: string | null) => (v && v.trim() ? parseAmount(v, mark) : null);
  const subtotal = amount(fields.subtotal);
  const tax = amount(fields.taxAmount);
  const total = amount(fields.total);
  const out: InvoiceWarning[] = [];
  if (subtotal !== null && tax !== null && total !== null && subtotal + tax !== total)
    for (const field of TOTAL_FIELDS) out.push({ field, code: "sum_mismatch" });
  const nets = lines.filter((l) => l.net !== null && l.net.trim());
  const values = nets.map((l) => parseAmount(l.net!, mark));
  const target =
    subtotal !== null
      ? (["subtotal", subtotal] as const)
      : tax === null && !fields.taxAmount?.trim() && total !== null
        ? (["total", total] as const)
        : null;
  if (
    target &&
    values.length &&
    values.every((v) => v !== null) &&
    values.reduce((a, b) => a! + b!, 0n) !== target[1]
  )
    out.push(
      { field: "lines", code: "sum_mismatch" },
      { field: target[0], code: "sum_mismatch" },
    );
  return out;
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

async function readInvoice(
  pages: PdfPage[],
  llm: LlmClient,
  second: SecondReader,
  options: ReadOptions,
): Promise<InvoiceReading> {
  const blocks = invoiceBlocks(pages, options.blockChars);
  const parts: InvoiceTranscript[] = [];
  for (const [i, block] of blocks.entries()) {
    await options.onStep?.(i + 1, blocks.length);
    parts.push(
      invoiceFromModel(await extract(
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
            : ""),
        options,
        "off",
        INVOICE_MODEL_SCHEMA,
      )),
    );
  }
  // Amounts are compared the way this document writes them ("1,250.00" or "1.250,00").
  const mark = detectDecimalMark(
    ...pages.map((p) => p.text),
    ...parts.map(amountValues),
  );
  // Header from the first part that prints it, totals from the last one.
  const fields = { ...parts[0].fields };
  const source = {} as Record<FieldKey, number>;
  for (const key of HEADER_FIELDS) {
    const at = parts.findIndex((p) => p.fields[key]);
    if (at >= 0) [fields[key], source[key]] = [parts[at].fields[key], at];
  }
  for (const key of TOTAL_FIELDS) {
    const at = parts.findLastIndex((p) => p.fields[key]);
    if (at >= 0) [fields[key], source[key]] = [parts[at].fields[key], at];
  }
  const gstAt = parts.findIndex((p) => p.supplierGstNumber);
  const supplierGstNumber = gstAt >= 0 ? parts[gstAt].supplierGstNumber : null;
  if (gstAt >= 0) source.supplierGstNumber = gstAt;
  const lines = parts.flatMap((p, block) =>
    p.lines.map((line, local) => ({ line, block, local })),
  );
  if (!fields.supplier && !fields.total && !lines.length)
    throw new UnreadableDocumentError();

  const warnings: InvoiceWarning[] = [];
  for (const [b, block] of blocks.entries()) {
    const mine = (Object.keys(source) as FieldKey[]).filter(
      (k) => source[k] === b,
    );
    const myLines = lines
      .map((l, global) => ({ ...l, global }))
      .filter((l) => l.block === b && l.global < MAX_INVOICE_LINES);
    if (block.text !== null) {
      const evidence = pageEvidence(block.text, mark);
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
      continue;
    }
    const image = await block.image!.render();
    const check = await secondReading(
      () => second.readInvoice(image, options.signal),
      options.signal,
    );
    if (!check) {
      warnings.push({ field: "document", code: "readers_disagree" });
      continue;
    }
    warnings.push(
      ...compareInvoice(
        parts[b],
        check,
        mine,
        myLines.map(({ local, global }) => ({ local, global })),
        mark,
      ),
    );
  }
  const read = lines.map((l) => l.line);
  warnings.push(...invoiceSumWarnings(fields, read, mark));
  // More lines than the contract keeps, or a list that stopped at the limit
  // short of the subtotal: either way the owner must know lines are missing.
  if (read.length > MAX_INVOICE_LINES || linesCutAtLimit(fields, read, mark))
    warnings.push({ field: "lines", code: "too_many_lines" });

  return invoiceReadingSchema.parse({
    fields,
    supplierGstNumber,
    lines: lines.slice(0, MAX_INVOICE_LINES).map((l) => l.line),
    textLayer: pages.every((p) => p.text !== null),
    warnings: capInvoiceWarnings(warnings),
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
  if (check.lines.length !== page.lines.length) out.push(null);
  page.lines.forEach((line, i) => {
    const other = check.lines![i];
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

/**
 * One call per page. A page whose balance only fails because of signs is fixed
 * from its printed balances (repairSignsFromBalances). A page whose values are
 * not on it or whose balance still does not tie is read once more with low
 * thinking and the second reading is kept; if that second reading fails, the
 * first is kept.
 * What still does not match becomes a warning; the document is only rejected
 * when it cannot be read at all.
 */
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
  for (const page of pages) {
    await options.onStep?.(page.page, pages.length);
    const block =
      page.text === null
        ? { text: null, image: page }
        : { text: "Page " + page.page + "\n" + page.text, image: null };
    const read = async (again: boolean) => {
      const part = await extract(
        llm,
        block,
        statementTranscriptSchema,
        PAGE_INSTRUCTION + (again ? REREAD_INSTRUCTION : ""),
        options,
        again ? "low" : "off",
      );
      // An empty or malformed answer is not a reading of the page.
      if (part.pages.length !== 1) throw new UnreadableDocumentError();
      return part;
    };
    let part = await read(false);
    mark ??= detectDecimalMark(
      [part.openingBalance, part.closingBalance, ...part.pages[0].lines.flatMap((l) => [l.amount, l.balance])].join("\n"),
    );
    let checked = checkStatementPage(part, page.text, { mark });
    // A page that only fails because of signs is fixed from its own balances.
    if (checked.issues.length && !checked.fromText && repairSignsFromBalances(part.pages[0], mark))
      checked = checkStatementPage(part, page.text, { mark });
    if (checked.issues.length && !checked.fromText) {
      // A second reading that fails (cut off, malformed) leaves the first one
      // and its warnings: the owner still gets the page, flagged.
      const again = await read(true).catch((error) => {
        options.signal?.throwIfAborted();
        if (error instanceof LlmError) return null;
        throw error;
      });
      if (again) {
        part = again;
        checked = checkStatementPage(part, page.text, { mark });
        if (checked.issues.length && !checked.fromText && repairSignsFromBalances(part.pages[0], mark))
          checked = checkStatementPage(part, page.text, { mark });
      }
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
    } else {
      const image = await page.render();
      const check = await secondReading(
        () => second.readStatementPage(image, options.signal),
        options.signal,
      );
      if (!check) add(page.page, null, "readers_disagree");
      else
        for (const line of compareStatementPage(current, check, mark))
          add(page.page, line, "readers_disagree");
    }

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
  return statementReadingSchema.parse({
    ...merged,
    warnings: capStatementWarnings(warnings),
  });
}
