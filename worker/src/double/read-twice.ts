import { z } from "zod";
import type { InvoicePaper, InvoiceReading } from "../contract.ts";
import { imageHalves } from "../documents/image.ts";
import { createSensitiveFinder } from "../egress/cleaner.ts";
import { CODEX, type DocumentInterpreter, type FindSensitive } from "../egress/documents.ts";
import { detectDecimalMark, inEvidence, pageEvidence } from "../pipelines/evidence.ts";
import { rowsOf, type IndependentReader } from "../pipelines/independent.ts";
import { agreedPaper, joinedPaper } from "../pipelines/paper.ts";
import {
  blurred,
  capInvoiceWarnings,
  checkInvoice,
  copyInvoice,
  FIELD_KIND,
  INVOICE_TASK,
  invoiceBlocks,
  invoiceSumsChecked,
  invoiceSumWarnings,
  joinInvoice,
  manyPapers,
  LINE_KIND,
  openPages,
  sheetsOf,
  transcribe,
  type Block,
  type FieldKey,
  type InvoiceCopy,
  type InvoiceTranscript,
} from "../pipelines/read.ts";
import { differentInvoices } from "../pipelines/printed.ts";
import { modelSecondReader, READING_SYSTEM } from "../pipelines/second-reader.ts";
import { LlmError, UnreadableDocumentError, type JobFile, type LlmClient, type Logger, type PdfPage } from "../types.ts";
import {
  backByAnswer,
  backByCopy,
  cellsOf,
  doubts,
  ESSENTIAL,
  joinTexts,
  linesInDoubt,
  mergedCopy,
  mergeReadings,
  nameWithin,
  openCells,
  pairInOrder,
  pairLines,
  same,
  settleByDates,
  settleByMajority,
  settleByPrintedTax,
  settleBySums,
  settleByRows,
  settleByText,
  settleLinesBySums,
  settleLineTax,
  type Cell,
  type Merged,
  type Voice,
} from "./compare.ts";
import { INDEPENDENT, PROGRAM, recorded } from "./steps.ts";
import type { JobAudit, Matcher, ReaderPair, ReaderRole } from "./types.ts";

// The double reading of an invoice: two local models read it whole, one after the other, and what differs is tested
// until it is proven or left for the person. In hybrid mode both also say what is private; only a text without anything
// that EITHER of them found leaves, and the answer from outside is a third reading. In the normal case the card changes
// model once; a second change only happens for a supplier, a date or a total nothing else settles.

export interface TwiceOptions {
  readers: ReaderPair;
  matcher?: Matcher | null;
  independent?: IndependentReader | null;
  audit?: JobAudit | null;
  /** Hybrid mode: the way out for a text, given who says what is private in it. Null when this document may not leave. */
  outside?: ((findSensitive: FindSensitive) => DocumentInterpreter | null) | null;
  log?: Logger;
  signal?: AbortSignal;
  onStep?(step: number, steps: number): Promise<void> | void;
}

/** Fields asked again in one question. A reading with more in doubt is a bad photo: the person sees the rest. */
const MAX_ASKED = 12;
/** How the two readers are numbered and compared: the main one first. */
const ROLES: readonly [ReaderRole, ReaderRole] = ["first", "second"];
const readable = (error: unknown) => error instanceof LlmError || error instanceof UnreadableDocumentError;
/** Stands in for a model that does not load when a reading only lacks its last checks: they confirm nothing. */
const NO_MODEL: LlmClient = {
  supportsImages: true,
  completeJson: () => Promise.reject(new LlmError("model_unavailable")),
};

/** Copies each photo once, however many ask for it, and writes it down. */
function onceEach(independent: IndependentReader, audit: JobAudit | null | undefined): IndependentReader {
  const read = new Map<Uint8Array, Promise<string>>();
  return {
    readText(image, signal) {
      let text = read.get(image);
      if (!text) read.set(image, (text = recorded(audit, { step: "copy_text", by: INDEPENDENT }, () => independent.readText(image, signal))));
      return text;
    },
  };
}

export async function readTwice(file: JobFile, options: TwiceOptions): Promise<InvoiceReading> {
  // Whatever ends the reading ends what is still being asked outside.
  const ended = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, ended.signal]) : ended.signal;
  try {
    return await readBoth(file, { ...options, signal });
  } finally {
    ended.abort();
  }
}

async function readBoth(file: JobFile, o: TwiceOptions & { signal: AbortSignal }): Promise<InvoiceReading> {
  const { readers, audit, signal } = o;
  const pages = await openPages(file);
  const blocks = invoiceBlocks(pages);
  const independent = o.independent ? onceEach(o.independent, audit) : null;
  const reading = { independent, signal, onStep: o.onStep };

  // What each model found private in each text. A text one of them did not look at cannot be cleaned.
  const found = new Map<ReaderRole, Map<string, Awaited<ReturnType<FindSensitive>>>>();
  const outside =
    o.outside?.(async (text) =>
      ROLES.flatMap((role) => {
        const items = found.get(role)?.get(text);
        if (!items) throw new LlmError("invalid_answer");
        return items;
      }),
    ) ?? null;
  // A photo is seen from outside through the text that whoever reads first copies of it. That one is always the main
  // reader: with the one the card had, the answer changed from one day to the next. It costs no change of model by itself:
  // the card has the main reader when nothing waits, and in a batch the photos wait for its turn (see batch.ts).
  const order = outside && blocks.some((block) => block.text === null) ? ROLES : readers.order();
  /** The text of every block, photos copied once by whoever reads first (null when one could not be), and the reading from outside. */
  const leaving: { texts: string[] | null; reading: Promise<InvoiceCopy | null> | null } = { texts: null, reading: null };

  const copies = new Map<ReaderRole, InvoiceCopy>();
  const failed: unknown[] = [];
  for (const role of order) {
    const by = readers.nameOf(role);
    let started = false;
    try {
      await readers.use(
        role,
        async (llm) => {
          if (outside) {
            if (role === order[0]) leaving.texts = await copyTexts(blocks, llm, by, o);
            const { texts } = leaving;
            if (texts && (role === order[0] || found.has(order[0]))) {
              const seen = await findPrivate(texts, llm, by, o);
              if (seen) found.set(role, seen);
            }
            // Asked while this model reads: both have already said what is private.
            if (texts && found.size === order.length) leaving.reading = askOutside(outside, pages, blocks, texts, signal);
          }
          started = true;
          copies.set(
            role,
            await recorded(audit, { step: "read", by }, () => {
              if (pages.some((page) => page.text === null) && !llm.supportsImages) throw new UnreadableDocumentError();
              return copyInvoice(pages, llm, reading, blocks);
            }),
          );
        },
        signal,
      );
    } catch (error) {
      signal.throwIfAborted();
      if (!readable(error)) throw error;
      failed.push(error);
      if (!started) await recorded(audit, { step: "read", by }, () => Promise.reject(error)).catch(() => undefined);
    }
  }
  if (outside && !leaving.reading) {
    // Less was hidden than the owner asked for: it stays here.
    o.log?.warn("document_kept_local", { failure: "not_cleaned" });
    audit?.step({ step: "find_private", where: "local", by: PROGRAM, startedAt: new Date().toISOString(), ms: 0, ok: false, failure: "not_cleaned" });
  }
  if (!copies.size) throw failed.find((error) => error instanceof LlmError) ?? failed[0];

  /** Works with a model that is, or should be, on the card; without it, its checks confirm nothing. */
  const onCard = async <T>(role: ReaderRole, work: (llm: LlmClient) => Promise<T>) => {
    try {
      return await readers.use(role, work, signal);
    } catch (error) {
      signal.throwIfAborted();
      if (!(error instanceof LlmError)) throw error;
      return work(NO_MODEL);
    }
  };
  const nameOf = (role: ReaderRole) => readers.nameOf(role).slice(0, 60);
  if (copies.size < 2) {
    const [[role, copy]] = copies;
    const alone = await onCard(role, (llm) => checkInvoice(pages, copy, llm, modelSecondReader(llm), reading));
    return { ...alone, crossCheck: { readers: [nameOf(role)], complete: false, choices: [] } };
  }

  // Compared always in this order, whichever read first: that only depends on which model the card had, and it decided
  // what was kept when nothing else did (measured: a photo that entered by itself 2 times of 3).
  const [a, b] = ROLES.map((role) => copies.get(role)!);
  const outer = await leaving.reading;
  signal.throwIfAborted();
  const allText = pages.every((page) => page.text !== null);
  const voices: [Voice, Voice, ...Voice[]] = [
    { reader: 0, copy: a, eyes: () => ROLES[0] },
    { reader: 1, copy: b, eyes: () => ROLES[1] },
  ];
  // Of a photo it only saw what the main reader copied.
  if (outer) voices.push({ reader: 2, copy: outer, eyes: (block) => ((block ? block.text !== null : allText) ? CODEX : order[0]) });
  const mark = detectDecimalMark(
    ...pages.map((page) => page.text),
    ...voices.flatMap(({ copy }) => [copy.fields.subtotal, copy.fields.taxAmount, copy.fields.total, ...copy.lines.flatMap(({ line }) => [line.net, line.gst])]),
  );
  const copied = (leaving.texts ?? []).filter((_, i) => blocks[i].text === null);
  const { merged, loaded } = await compareAndTest({ pages, voices, order, mark, copied, independent }, o);

  const papers = (copy: InvoiceCopy): InvoicePaper => joinedPaper([...copy.parts.values()].map((part) => part.paper));
  const both = { paper: agreedPaper(papers(a), papers(b)), papers: manyPapers(a) || manyPapers(b), copied };
  const checked = await onCard(loaded, (llm) => checkInvoice(pages, mergedCopy(merged, a), llm, modelSecondReader(llm), reading, both));
  const left = doubts(merged);
  // A paper that is not to pay has no date to pay by (see checkInvoice), nor a doubt about it.
  if (checked.paper?.kind === "other") left.warnings = left.warnings.filter(({ field }) => field !== "dueDate");
  // Each one took a different invoice of the file, whole and adding up; or one found several among the pages.
  const whole = [a, b].filter((copy) => {
    const lines = copy.lines.map(({ line }) => line);
    return invoiceSumsChecked(copy.fields, lines, mark) && !invoiceSumWarnings(copy.fields, lines, mark).length;
  });
  const several = [whole.map((copy) => copy.fields), ...[a, b].map((copy) => [...copy.parts.values()].map((part) => part.fields))].some((heads) => differentInvoices(heads, mark));
  if (several && checked.paper?.kind !== "other" && checked.paper?.kind !== "credit_note") left.warnings.push({ field: "document", code: "several_invoices" });
  const warnings = capInvoiceWarnings([...checked.warnings, ...left.warnings]);
  const doubtful = left.warnings.length > 0;
  return {
    ...checked,
    warnings,
    // A value still in doubt is not proven, even if it is printed somewhere.
    checks: { ...checked.checks!, evidence: checked.checks!.evidence && !doubtful },
    ...(checked.independentReading === undefined ? {} : { independentReading: checked.independentReading && !doubtful }),
    crossCheck: {
      readers: [...ROLES.map(nameOf), ...(outer ? [CODEX] : [])],
      complete: true,
      choices: left.choices.filter(({ field }) => warnings.some((w) => w.field === field && w.code === "readers_disagree")).slice(0, 50),
    },
  };
}

// ------------------------------------------------------------------ hybrid

async function copyTexts(blocks: Block[], llm: LlmClient, by: string, o: TwiceOptions & { signal: AbortSignal }): Promise<string[] | null> {
  const texts: string[] = [];
  for (const block of blocks) {
    if (block.text !== null) {
      texts.push(block.text);
      continue;
    }
    const text = await recorded(o.audit, { step: "copy_text", by }, () => transcribe(llm, block.image!, { signal: o.signal }), (copy) => ({ ok: copy !== null }));
    if (text === null) return null;
    texts.push("Page " + block.image!.page + "\n" + text);
  }
  return texts;
}

/** What this model finds private in each text; null when it could not look at them all. */
async function findPrivate(texts: string[], llm: LlmClient, by: string, o: TwiceOptions & { signal: AbortSignal }) {
  const find = createSensitiveFinder(llm);
  try {
    return await recorded(
      o.audit,
      { step: "find_private", by },
      async () => {
        const seen = new Map<string, Awaited<ReturnType<FindSensitive>>>();
        for (const text of texts) seen.set(text, await find(text, o.signal));
        return seen;
      },
      (seen) => {
        const hidden: Record<string, number> = {};
        for (const item of new Set([...seen.values()].flat().map(({ kind, value }) => kind + " " + value))) {
          const kind = item.slice(0, item.indexOf(" "));
          hidden[kind] = (hidden[kind] ?? 0) + 1;
        }
        return { hidden };
      },
    );
  } catch {
    o.signal.throwIfAborted();
    return null;
  }
}

/** The reading from outside, or null unless every part came back. Never rejects: it is asked while a model reads. */
async function askOutside(outside: DocumentInterpreter, pages: PdfPage[], blocks: Block[], texts: string[], signal: AbortSignal): Promise<InvoiceCopy | null> {
  try {
    const answers = await Promise.all(await outside.interpret(texts, INVOICE_TASK, signal));
    if (answers.some((answer) => answer === null)) return null;
    const parts = (answers as InvoiceTranscript[]).map((part, i) => (blocks[i].text === null ? onlyCopied(part, texts[i]) : part));
    return joinInvoice(pages, blocks, parts);
  } catch {
    return null;
  }
}
/** An answer about a photo without what is not in the text it was given. */
function onlyCopied(part: InvoiceTranscript, text: string): InvoiceTranscript {
  const evidence = pageEvidence(text);
  const keep = (kind: (typeof FIELD_KIND)[FieldKey], value: string | null) => (value && kind !== "text" && !inEvidence(evidence, kind, value) ? null : value);
  return {
    ...part,
    fields: Object.fromEntries(
      Object.entries(part.fields).map(([key, value]) => [key, key === "currencyReference" ? value : keep(FIELD_KIND[key as FieldKey], value)]),
    ) as InvoiceTranscript["fields"],
    supplierGstNumber: keep("identifier", part.supplierGstNumber),
    lines: part.lines.map((line) => ({ ...line, net: keep("amount", line.net), gst: keep("amount", line.gst) })),
  };
}

// ------------------------------------------------------- comparing and testing

interface Readings {
  pages: PdfPage[];
  voices: [Voice, Voice, ...Voice[]];
  order: readonly [ReaderRole, ReaderRole];
  mark: Merged["mark"];
  /** The photos' text as the first model copied it, in hybrid mode. */
  copied: string[];
  independent: IndependentReader | null;
}

async function compareAndTest(r: Readings, o: TwiceOptions & { signal: AbortSignal }): Promise<{ merged: Merged; loaded: ReaderRole }> {
  const { pages, voices, order } = r;
  const { audit, readers, signal } = o;
  const text = pages.every((page) => page.text !== null) ? pages.map((page) => page.text).join("\n") : null;

  const sheets = sheetsOf(pages);

  const merged = await pairReadings(r, text, o);
  const blurredPhoto = openCells(merged).length > 0 && (await anyBlurred(pages));
  const names = new Map(cellsOf(merged).map(({ field, cell }) => [cell, field]));
  const waiting = () => openCells(merged).map(({ cell }) => cell);
  /** Tests that need no model, in order of what they prove. */
  const byCode = () => {
    if (text !== null) {
      settleByText(merged, text);
      settleByRows(merged, sheets);
      settleByPrintedTax(merged, sheets, voices[0].copy.blocks);
    }
    settleBySums(merged);
    settleByDates(merged);
    settleByMajority(merged, blurredPhoto);
    settleBySums(merged);
    settleLineTax(merged, [voices[0].reader, voices[1].reader]);
  };
  /** Runs a test on what is open and says which fields it settled. */
  const tested = (before: Cell[]) => {
    const named = (cells: Cell[]) => cells.map((cell) => names.get(cell)!);
    return { fields: named(before), settled: named(before.filter((cell) => cell.settled)) };
  };

  const open = waiting();
  const missing = linesInDoubt(merged);
  await recorded(
    audit,
    { step: "compare", by: PROGRAM },
    async () => {
      settleLinesBySums(merged, voices);
      byCode();
      if (r.copied.length && waiting().length) {
        backByCopy(merged, [...pages.flatMap((page) => page.text ?? []), ...r.copied].join("\n"), order[0]);
        settleByMajority(merged, blurredPhoto);
      }
    },
    () => {
      const { fields, settled } = tested(open);
      return { fields: [...fields, ...(missing ? ["lines"] : [])], settled: [...settled, ...(missing && !linesInDoubt(merged) ? ["lines"] : [])] };
    },
  );

  if (r.independent && text === null && waiting().length) {
    const before = waiting();
    const seen = await recorded(audit, { step: "recheck", by: INDEPENDENT }, async () => {
      const all = await everyPage(pages, r.independent!, signal);
      if (all !== null) backByCopy(merged, all, INDEPENDENT);
      byCode();
      return all;
    }, (all) => ({ ...tested(before), ok: all !== null }));
    if (seen === null) signal.throwIfAborted();
  }

  // Both are asked the same, the one on the card first, and only then is anything settled: with only one of them, or
  // stopping at the first that changes its mind, the result would depend on which one the card had. On a blurred photo a
  // second word decides nothing (see settleByMajority): the person sees both values without waiting for it.
  let loaded = order[1];
  const cells = blurredPhoto ? [] : waiting();
  const asked = [...cells.filter(({ key }) => ESSENTIAL.includes(key)), ...cells.filter(({ key }) => !ESSENTIAL.includes(key))].slice(0, MAX_ASKED);
  const said = new Map<ReaderRole, string[]>();
  const decide = () => {
    for (const role of ROLES) asked.forEach((cell, i) => backByAnswer(merged, cell, said.get(role)?.[i] ?? "", role));
    byCode();
  };
  for (const role of asked.length ? [order[1], order[0]] : []) {
    try {
      await readers.use(
        role,
        async (llm) => {
          loaded = role;
          await recorded(audit, { step: "recheck", by: readers.nameOf(role) }, async () => {
            const answers = await askAgain(llm, asked, merged, pages, signal);
            said.set(role, answers);
            if (said.size === order.length) decide();
          }, () => tested(asked));
        },
        signal,
      );
    } catch (error) {
      signal.throwIfAborted();
      if (!readable(error)) throw error;
      if (loaded !== role)
        await recorded(audit, { step: "recheck", by: readers.nameOf(role), fields: asked.map((cell) => names.get(cell)!) }, () => Promise.reject(error)).catch(() => undefined);
    }
  }
  // One of them could not answer: what the other said still counts.
  if (said.size === 1) decide();
  return { merged, loaded };
}

async function anyBlurred(pages: PdfPage[]) {
  for (const page of pages) if (page.text === null && (await blurred(await page.render()))) return true;
  return false;
}

/** The readings side by side; the small model says which names and descriptions are the same with other words. */
async function pairReadings({ voices, mark }: Readings, text: string | null, o: TwiceOptions & { signal: AbortSignal }): Promise<Merged> {
  const [a, b] = voices.map(({ copy }) => copy);
  const [linesA, linesB] = [a, b].map((copy) => copy.lines.map(({ line }) => line));
  const pairs = pairLines(linesA, linesB, mark);
  const [freeA, freeB] = [linesA.flatMap((_, i) => (pairs[i] === null ? [i] : [])), linesB.flatMap((_, j) => (pairs.includes(j) ? [] : [j]))];
  const words = (copy: InvoiceCopy, i: number) => copy.lines[i].line.description ?? "";
  const differ = (x: string | null, y: string | null) => !!x?.trim() && !!y?.trim() && !same("description", x, y, mark);
  const fields = [
    ...(differ(a.fields.supplier, b.fields.supplier) ? [{ field: "supplier", a: a.fields.supplier!, b: b.fields.supplier! }] : []),
    ...pairs.flatMap((j, i) => (j !== null && differ(words(a, i), words(b, j)) ? [{ field: "line " + i, a: words(a, i), b: words(b, j) }] : [])),
  ];
  const { matcher } = o;
  const ask = matcher && (fields.length > 0 || (freeA.length > 0 && freeB.length > 0));
  const answer = ask
    ? await recorded(
        o.audit,
        { step: "compare", by: matcher.name },
        () => matcher.match({ fields, linesA: freeA.map((i) => words(a, i)), linesB: freeB.map((j) => words(b, j)) }, o.signal),
        (said) => ({ ok: said !== null }),
      ).catch(() => {
        o.signal.throwIfAborted();
        return null;
      })
    : null;
  o.signal.throwIfAborted();
  const alike = new Set(answer?.same.filter((field) => fields.some((asked) => asked.field === field)));
  answer?.lines.slice(0, freeA.length).forEach((at, i) => {
    const j = at === null ? undefined : freeB[at];
    if (j === undefined || pairs.includes(j)) return;
    pairs[freeA[i]] = j;
    alike.add("line " + freeA[i]);
  });
  pairInOrder(pairs, linesB.length);
  const merged = mergeReadings(voices, pairs, mark);
  if (alike.has("supplier") && nameWithin(a.fields.supplier!, b.fields.supplier!)) joinTexts(merged, merged.header.supplier, text);
  for (const row of merged.rows) {
    const i = a.lines.findIndex((line) => line === row.from.get(0));
    if (alike.has("line " + i)) joinTexts(merged, row.cells.description, text);
  }
  return merged;
}

/** The text of the whole paper with its photos copied by the other model; null when it could not copy one. */
async function everyPage(pages: PdfPage[], independent: IndependentReader, signal: AbortSignal): Promise<string | null> {
  const texts: string[] = [];
  for (const page of pages) {
    if (page.text !== null) {
      texts.push(page.text);
      continue;
    }
    try {
      texts.push(rowsOf(await independent.readText(await page.render(), signal)).join("\n"));
    } catch {
      signal.throwIfAborted();
      return null;
    }
  }
  return texts.join("\n");
}

const ASKED: Record<FieldKey | keyof typeof LINE_KIND, string> = {
  supplier: "the name of the business that issues the invoice and asks to be paid, not its customer",
  invoiceNumber: "the invoice number, or this paper's own number when it is not an invoice",
  invoiceDate: "the date the invoice, or this paper, was issued",
  dueDate: "the date payment is due",
  subtotal: "the subtotal before tax",
  taxAmount: "the total tax amount",
  total: "the invoice total, tax included",
  currencyReference: "the currency of the amounts",
  supplierGstNumber: "the supplier's tax (GST or VAT) registration number",
  description: "the description",
  quantity: "the quantity",
  net: "the net amount before tax",
  gst: "the tax amount",
};
/**
 * A narrow question about the fields in doubt, on a closer view: the page in two halves, so the print is larger than when
 * it was read. It is not told what was read, nor that anything differs. One answer per field, "" when it is not printed.
 */
async function askAgain(llm: LlmClient, cells: Cell[], merged: Merged, pages: PdfPage[], signal: AbortSignal): Promise<string[]> {
  if (!llm.supportsImages) throw new LlmError("model_unavailable");
  // The header is on the first page and the totals on the last one.
  const images: Uint8Array[] = [];
  for (const page of new Set([pages[0], pages.at(-1)!])) {
    const image = await page.render();
    images.push(...((await imageHalves(image, "rows")) ?? [image]));
  }
  // Counted again: a line that was proven not to be printed is gone.
  const names = new Map(cellsOf(merged).map(({ field, cell }) => [cell, field]));
  const question = (cell: Cell) => {
    const at = /^lines\[(\d+)\]/.exec(names.get(cell)!);
    if (!at) return ASKED[cell.key];
    const { description } = merged.rows[+at[1]]?.cells ?? {};
    const known = cell !== description && description?.settled ? description.options[description.chosen].value : null;
    return `${ASKED[cell.key]} of goods or services line ${+at[1] + 1}` + (known ? ` (${JSON.stringify(known)})` : "");
  };
  const keys = cells.map((_, i) => "v" + (i + 1));
  const answer = z.strictObject(Object.fromEntries(keys.map((key) => [key, z.string().max(300)])));
  const values = await llm.completeJson({
    system:
      READING_SYSTEM +
      " The images are the upper and lower halves of an invoice's pages, in order. Find only these values and copy each one character by character: " +
      cells.map((cell, i) => keys[i] + " = " + question(cell)).join("; ") +
      ". Use an empty string for a value that is not printed.",
    user: "Invoice images 1 to " + images.length,
    images,
    parse: answer,
    schema: z.toJSONSchema(answer, { target: "draft-7" }),
    maxTokens: 1024,
    thinking: "off",
    signal,
  });
  return keys.map((key) => values[key]);
}
