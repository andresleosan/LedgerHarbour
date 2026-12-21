// Measures the real reading pipelines against invented documents with known answers.
// The report holds only fixture ids, field names, codes and aggregate numbers:
// never text, amounts or model answers from a document.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { freemem, totalmem } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type {
  InvoiceReading,
  LineProposalInput,
  StatementReadingOutput,
} from "./contract.ts";
import {
  CATEGORIES,
  PROPOSAL_OPTIONS,
  type Category,
  type FixtureEntry,
  type InvoiceFixture,
  type StatementFixture,
} from "./fixtures/generate.ts";
import { proposeLine } from "./pipelines/proposal.ts";
import { readDocument, type Reading } from "./pipelines/read.ts";
import { CATCH_ALL, tableMatch } from "./pipelines/review.ts";
import {
  LlmError,
  UnreadableDocumentError,
  type JobFile,
  type LlmClient,
  type LlmRequest,
} from "./types.ts";

export type Provenance = "simulated" | "measured";
export type Outcome = "correct" | "warned" | "silent" | "omitted";
export interface OutcomeCounts {
  correct: number;
  /** Wrong value that arrived with a warning. */
  warned: number;
  /** Wrong value that arrived without any warning: the main metric. */
  silent: number;
  /** Expected value that came back empty. */
  omitted: number;
  total: number;
}
/** A client for the bench says where its numbers come from. */
export interface BenchLlm extends LlmClient {
  readonly provenance: Provenance;
  /** Cumulative completion tokens, when the engine reports them. */
  usage?(): { completionTokens: number };
}

// ---------- thresholds ----------

export const BENCH_METRICS = [
  "reading.silentErrorRate",
  "reading.fieldAccuracy",
  "reading.omittedRate",
  "reading.failedDocumentRate",
  "reading.statementPagesTied",
  "reading.expectedWarningsRaised",
  "speed.secondsPerPageP95",
  "memory.peakRamMb",
  "memory.peakVramMb",
  "proposal.accuracy",
  "proposal.silentRate",
  "classification.silentRate",
] as const;
export type BenchMetric = (typeof BENCH_METRICS)[number];
const limit = z
  .strictObject({ min: z.number().optional(), max: z.number().optional() })
  .refine((l) => l.min !== undefined || l.max !== undefined);
export const benchThresholdsSchema = z.strictObject({
  $comment: z.string().optional(),
  status: z.enum(["por acordar", "acordado"]),
  declared: z.iso.date(),
  limits: z.partialRecord(z.enum(BENCH_METRICS), limit),
});
export type BenchThresholds = z.infer<typeof benchThresholdsSchema>;

/** Thresholds are read and fingerprinted before any document runs. */
export async function loadThresholds(path: string) {
  const text = await readFile(path, "utf8");
  return {
    thresholds: benchThresholdsSchema.parse(JSON.parse(text)),
    sha256: createHash("sha256").update(text).digest("hex"),
  };
}

// ---------- classification ----------

export interface ClassifierRow {
  ref: string;
  description: string;
  amountPence: number;
}
export interface ClassifierAnswer {
  ref: string;
  category: Category | null;
  review: boolean;
}
export interface Classifier {
  id: "table" | "local" | "external";
  provenance: Provenance;
  classify(rows: ClassifierRow[]): Promise<ClassifierAnswer[]>;
}

/** The product's fixed concept table (review.ts), with no model. */
export function tableClassifier(): Classifier {
  return {
    id: "table",
    provenance: "measured",
    async classify(rows) {
      return rows.map((row) => {
        const hit = tableMatch(row, "", PROPOSAL_OPTIONS);
        return hit
          ? { ref: row.ref, category: categoryOf(hit.option.id), review: false }
          : { ref: row.ref, category: null, review: true };
      });
    },
  };
}

/** Category a proposal option stands for; owner money and transfers are not expenses. */
export function categoryOf(optionId: string): Category {
  const label = PROPOSAL_OPTIONS.find((o) => o.id === optionId);
  return label?.kind === "category" ? (label.label as Category) : "unclassified";
}

/**
 * A pretend external answer: right by the oracle except every `wrongEvery`-th
 * row, which comes back confidently wrong. Always simulated.
 */
export function simulatedExternalClassifier(
  oracle: (row: ClassifierRow) => Category | null,
  wrongEvery = 9,
): Classifier {
  return {
    id: "external",
    provenance: "simulated",
    async classify(rows) {
      return rows.map((row, i) => {
        const right = oracle(row);
        if (wrongEvery > 0 && (i + 1) % wrongEvery === 0 && right) {
          const wrong = CATEGORIES.find((c) => c !== right && c !== "unclassified")!;
          return { ref: row.ref, category: wrong, review: false };
        }
        return { ref: row.ref, category: right, review: right === null };
      });
    },
  };
}

// ---------- simulated model ----------

export type SimulatedCall = "statement_page" | "statement_header" | "invoice" | "proposal";
/**
 * A model that answers with the expected reading. `tweak` may alter any answer
 * to stage a mistake. Every number it produces is marked simulated.
 */
export function simulatedLlmFactory(
  entries: FixtureEntry[],
  tweak?: (entry: FixtureEntry | null, call: SimulatedCall, answer: unknown, index: number) => unknown,
): (entry: FixtureEntry | null) => BenchLlm {
  const labels = new Map<string, { category: Category; optionId: string }>();
  for (const entry of entries)
    if (entry.kind === "statement_read")
      for (const label of entry.labels)
        labels.set(entry.expected.pages[label.page - 1].lines[label.line].description, label);
  return (entry) => {
    let calls = 0;
    return {
      provenance: "simulated",
      supportsImages: true,
      async completeJson<T>(request: LlmRequest<T>): Promise<T> {
        const index = calls++;
        const props = (request.schema.properties ?? {}) as Record<string, unknown>;
        let call: SimulatedCall;
        let answer: unknown;
        if ("optionId" in props) {
          call = "proposal";
          const description = JSON.parse(request.user.split("\n")[0].split(" | ")[1]);
          answer = {
            optionId: labels.get(description)?.optionId ?? "cat-other",
            reason: "Simulated.",
            ruleText: "",
          };
        } else if (entry?.kind === "statement_read" && "pages" in props) {
          call = "statement_page";
          // The page is named at the start of the text ("Page 3"); an image page counts calls.
          const named = /^Page (\d+)\n/.exec(request.user);
          const page = entry.expected.pages[named ? +named[1] - 1 : index];
          if (!page) throw new LlmError("invalid_answer");
          answer = structuredClone({
            bankName: entry.expected.bankName,
            accountNumber: entry.expected.accountNumber,
            periodStart: entry.expected.periodStart,
            periodEnd: entry.expected.periodEnd,
            openingBalance: page.openingBalance,
            closingBalance: page.closingBalance,
            pages: [{ ...page, page: 1 }],
          });
        } else if (entry?.kind === "statement_read" && "bankName" in props) {
          call = "statement_header";
          const { bankName, accountNumber, periodStart, periodEnd } = entry.expected;
          answer = { bankName, accountNumber, periodStart, periodEnd };
        } else if (entry?.kind === "invoice_read" && "fields" in props) {
          call = "invoice";
          const { warnings: _w, ...rest } = structuredClone(entry.expected);
          void _w;
          answer = { ...rest, lines: rest.lines.slice(0, 20), textLayer: false };
        } else throw new LlmError("invalid_answer");
        if (tweak) answer = tweak(entry, call, answer, index);
        return request.parse.parse(answer);
      },
    };
  };
}

// ---------- comparison ----------

const MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
function money(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  let text = value.trim().replace(/[£$€\s\u00a0]|GBP/gi, "");
  let sign = 1n;
  if (/^\(.*\)$/.test(text)) [sign, text] = [-1n, text.slice(1, -1)];
  if (/(DR|OD)$/i.test(text)) [sign, text] = [-1n, text.slice(0, -2)];
  else if (/CR$/i.test(text)) text = text.slice(0, -2);
  if (/^[-−]/.test(text)) [sign, text] = [-sign, text.slice(1)];
  else if (text.startsWith("+")) text = text.slice(1);
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, cents = ""] = text.replace(/,/g, "").split(".");
  return sign * BigInt(whole + cents.padEnd(2, "0"));
}
function isoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  let m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (m) return text;
  m = /^(\d{1,2})\s+([a-z]{3})[a-z]*\.?\s+(\d{4}|\d{2})$/.exec(text);
  if (m && MONTHS.includes(m[2]))
    return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}
const words = (value: unknown) =>
  String(value).trim().replace(/\s+/g, " ").toLowerCase();
type ValueKind = "money" | "date" | "text" | "number" | "boolean";
const empty = (v: unknown) =>
  v === null || v === undefined || (typeof v === "string" && !v.trim());
function same(kind: ValueKind, truth: unknown, got: unknown) {
  if (kind === "money") {
    const [a, b] = [money(truth), money(got)];
    return a !== null && b !== null ? a === b : words(truth) === words(got);
  }
  if (kind === "date") {
    const [a, b] = [isoDate(truth), isoDate(got)];
    return a !== null && b !== null ? a === b : words(truth) === words(got);
  }
  if (kind === "text") return words(truth) === words(got);
  return truth === got;
}
/** How one expected value arrived. Empty expected and empty read counts as correct. */
export function judge(
  kind: ValueKind,
  truth: unknown,
  got: unknown,
  warned: boolean,
): Outcome {
  if (kind !== "boolean" && empty(truth))
    return empty(got) ? "correct" : warned ? "warned" : "silent";
  if (kind !== "boolean" && empty(got)) return "omitted";
  if (same(kind, truth, got)) return "correct";
  return warned ? "warned" : "silent";
}

const zero = (): OutcomeCounts => ({ correct: 0, warned: 0, silent: 0, omitted: 0, total: 0 });
function add(counts: OutcomeCounts, outcome: Outcome, n = 1) {
  counts[outcome] += n;
  counts.total += n;
}
function merge(into: OutcomeCounts, from: OutcomeCounts) {
  for (const key of ["correct", "warned", "silent", "omitted", "total"] as const)
    into[key] += from[key];
}
type Tally = Record<string, OutcomeCounts>;
function tally(t: Tally, field: string, outcome: Outcome) {
  add((t[field] ??= zero()), outcome);
}

type AnyWarning = { page?: number; line?: number | null; field?: string; code: string };
const fieldPath = (f: string) => f.replace(/\[(\d+)\]/g, ".$1").replace(/\//g, ".").replace(/^\./, "");
/** A warning covers a path if it names it, a parent of it, or its last segment. */
function covers(warning: AnyWarning, path: string) {
  if (!warning.field) return false;
  const f = fieldPath(warning.field);
  return f === path || path.startsWith(f + ".") || path.split(".").at(-1) === f;
}

interface StatementScore {
  fields: Tally;
  missingLines: number;
  inventedLines: number;
  pagesExpected: number;
  pagesTied: number;
  pagesUntiedWarned: number;
  pagesUntiedSilent: number;
  /**
   * Warnings on what was read right: a line whose every value is exact, or a
   * page (line null) that ties with exact balances and no missing or invented
   * line, or a page with no movements at all (terms). They cost the owner a
   * look for nothing, and every correct value still scores "correct".
   */
  falseWarnings: number;
}
function ties(page: StatementReadingOutput["pages"][number], carried: bigint | null) {
  const open = empty(page.openingBalance) ? carried : money(page.openingBalance);
  const close = money(page.closingBalance);
  const amounts = page.lines.map((l) => money(l.amount));
  if (open === null || close === null || amounts.some((a) => a === null)) return null;
  return amounts.reduce((s, a) => s! + a!, open) === close;
}
export function scoreStatement(
  truth: StatementReadingOutput,
  got: StatementReadingOutput,
): StatementScore {
  const warnings = got.warnings as AnyWarning[];
  const fields: Tally = {};
  // Header values are covered by a warning naming them or by a page-level warning.
  const docWarned = (path: string) =>
    warnings.some((w) => covers(w, path) || (!w.field && (w.line === null || w.line === undefined)));
  const header: [keyof StatementReadingOutput, ValueKind][] = [
    ["bankName", "text"],
    ["accountNumber", "text"],
    ["periodStart", "date"],
    ["periodEnd", "date"],
    ["openingBalance", "money"],
    ["closingBalance", "money"],
  ];
  // A page-level warning also covers the header: it is for nothing only when the header is right too.
  let headerOk = true;
  for (const [key, kind] of header) {
    const outcome = judge(kind, truth[key], got[key], docWarned(key));
    if (outcome !== "correct") headerOk = false;
    tally(fields, "header." + key, outcome);
  }
  const score: StatementScore = {
    fields,
    missingLines: 0,
    inventedLines: 0,
    pagesExpected: truth.pages.length,
    pagesTied: 0,
    pagesUntiedWarned: 0,
    pagesUntiedSilent: 0,
    falseWarnings: 0,
  };
  const lineRight = new Set<string>();
  const pageRight = new Set<number>();
  const pageWarned = (p: number, line: number | null, path: string) =>
    warnings.some(
      (w) =>
        covers(w, path) ||
        (w.page === p && (w.line === null || w.line === undefined || w.line === line)),
    );
  let carried: bigint | null = null;
  for (const expected of truth.pages) {
    const p = expected.page;
    const read = got.pages.find((page) => page.page === p);
    const lines = read?.lines ?? [];
    let pageOk = true;
    for (const key of ["openingBalance", "closingBalance"] as const) {
      const outcome = judge("money", expected[key], read?.[key], pageWarned(p, null, `pages.${p}.${key}`));
      if (outcome !== "correct") pageOk = false;
      tally(fields, "page." + key, outcome);
    }
    // Pair by date and amount first, then the rest in order.
    const pairs: [number, number][] = [];
    const freeGot = new Set(lines.map((_, i) => i));
    const freeTruth: number[] = [];
    expected.lines.forEach((line, i) => {
      const j = [...freeGot].find(
        (k) => same("date", line.date, lines[k].date) && same("money", line.amount, lines[k].amount),
      );
      if (j === undefined) freeTruth.push(i);
      else {
        pairs.push([i, j]);
        freeGot.delete(j);
      }
    });
    const rest = [...freeGot];
    freeTruth.forEach((i, n) => {
      if (n < rest.length) pairs.push([i, rest[n]]);
      else {
        pageOk = false;
        score.missingLines++;
        for (const key of ["date", "description", "amount", "balance"] as const)
          if (!empty(expected.lines[i][key])) tally(fields, "line." + key, "omitted");
      }
    });
    for (const j of rest.slice(freeTruth.length)) {
      pageOk = false;
      score.inventedLines++;
      tally(fields, "line.invented", pageWarned(p, j, `pages.${p}.lines.${j}`) ? "warned" : "silent");
    }
    const kinds = { date: "date", description: "text", amount: "money", balance: "money" } as const;
    for (const [i, j] of pairs) {
      let right = true;
      for (const key of ["date", "description", "amount", "balance"] as const) {
        const outcome = judge(kinds[key], expected.lines[i][key], lines[j][key], pageWarned(p, j, `pages.${p}.lines.${j}.${key}`));
        if (outcome !== "correct") right = false;
        tally(fields, "line." + key, outcome);
      }
      if (right) lineRight.add(p + ":" + j);
    }
    if (read && ties(read, carried) === true) {
      score.pagesTied++;
      if (pageOk) pageRight.add(p);
    }
    else if (pageWarned(p, null, `pages.${p}`)) score.pagesUntiedWarned++;
    else score.pagesUntiedSilent++;
    carried = read ? money(read.closingBalance) : null;
  }
  for (const extra of got.pages.filter((page) => !truth.pages.some((t) => t.page === page.page)))
    extra.lines.forEach((_, j) => {
      score.inventedLines++;
      tally(fields, "line.invented", pageWarned(extra.page, j, `pages.${extra.page}.lines.${j}`) ? "warned" : "silent");
    });
  // A page the truth does not list has no movements (a page of terms): a
  // warning on the page itself, with nothing read from it, is for nothing.
  const noMovements = (p: number) =>
    !truth.pages.some((t) => t.page === p) && !got.pages.find((g) => g.page === p)?.lines.length;
  score.falseWarnings = warnings.filter((w) =>
    w.line === null || w.line === undefined
      ? headerOk && (pageRight.has(w.page!) || noMovements(w.page!))
      : lineRight.has(w.page + ":" + w.line),
  ).length;
  return score;
}

export function scoreInvoice(truth: InvoiceReading, got: InvoiceReading) {
  const warnings = got.warnings as AnyWarning[];
  const fields: Tally = {};
  const warned = (path: string) => warnings.some((w) => covers(w, path));
  const kinds: Record<keyof InvoiceReading["fields"], ValueKind> = {
    supplier: "text",
    invoiceNumber: "text",
    invoiceDate: "date",
    dueDate: "date",
    subtotal: "money",
    taxAmount: "money",
    total: "money",
    currencyReference: "text",
  };
  for (const key of Object.keys(kinds) as (keyof typeof kinds)[])
    tally(fields, "fields." + key, judge(kinds[key], truth.fields[key], got.fields[key], warned("fields." + key)));
  tally(fields, "supplierGstNumber", judge("text", truth.supplierGstNumber, got.supplierGstNumber, warned("supplierGstNumber")));
  tally(fields, "textLayer", judge("boolean", truth.textLayer, got.textLayer, false));
  const tooMany = warnings.some((w) => w.code === "too_many_lines");
  let missingLines = 0;
  const lineKinds = { description: "text", quantity: "number", net: "money", gst: "money" } as const;
  truth.lines.forEach((line, i) => {
    const read = got.lines[i];
    if (!read) {
      missingLines++;
      for (const key of Object.keys(lineKinds) as (keyof typeof lineKinds)[])
        if (!empty(line[key])) tally(fields, "line." + key, tooMany ? "warned" : "omitted");
      return;
    }
    for (const key of Object.keys(lineKinds) as (keyof typeof lineKinds)[])
      tally(fields, "line." + key, judge(lineKinds[key], line[key], read[key], warned(`lines.${i}.${key}`)));
  });
  const inventedLines = Math.max(0, got.lines.length - truth.lines.length);
  for (let j = truth.lines.length; j < got.lines.length; j++)
    tally(fields, "line.invented", warned(`lines.${j}`) ? "warned" : "silent");
  return { fields, missingLines, inventedLines };
}

// ---------- the run ----------

/** RAM in use on the whole PC and VRAM in use on the first GPU, in MB. */
export function systemMemorySampler(
  run: (program: "nvidia-smi", args: string[]) => Promise<string>,
): () => Promise<MemorySample> {
  return async () => {
    let vramMb: number | null = null;
    try {
      const used = Number(
        (await run("nvidia-smi", ["--query-gpu=memory.used", "--format=csv,noheader,nounits"])).trim().split("\n")[0],
      );
      if (Number.isFinite(used)) vramMb = used;
    } catch {
      vramMb = null;
    }
    return { ramMb: Math.round((totalmem() - freemem()) / 1048576), vramMb };
  };
}

export interface MemorySample {
  ramMb: number | null;
  vramMb: number | null;
}
export interface BenchOptions {
  fixtures: FixtureEntry[];
  /** Folder the fixture files were written to. */
  fixturesDir: string;
  /** Loaded with loadThresholds before the run. */
  thresholds: { thresholds: BenchThresholds; sha256: string };
  /** Model label for the report, e.g. a quantisation name; never a path. */
  model?: string;
  /** How many statement lines go through the line proposal (default 20, 0 skips). */
  proposalLines?: number;
  /** Defaults to the placeholder table, the local model and a simulated external answer. */
  classifiers?: Classifier[];
}
export interface BenchDeps {
  /** The client for a fixture, or for proposals and classification when null. */
  llmFor(entry: FixtureEntry | null): BenchLlm;
  readBytes(path: string): Promise<Uint8Array>;
  now(): number;
  sampleMemory?(): Promise<MemorySample>;
  read?: typeof readDocument;
  propose?: typeof proposeLine;
}
export interface DocumentRow {
  id: string;
  docType: string;
  variant: string;
  kind: FixtureEntry["kind"];
  pages: number;
  ms: number;
  msPerPage: number;
  tokensPerSecond: number | null;
  failure: string | null;
  counts: OutcomeCounts;
  missingLines: number;
  inventedLines: number;
  pagesTied: number | null;
  expectedWarnings: number;
  expectedWarningsRaised: number;
  /** Statements: warnings on values read right (see StatementScore.falseWarnings); null for invoices. */
  falseWarnings: number | null;
  /** Values the deterministic parser changed after the model answered; null when unknown. */
  parserChangedFields: number | null;
  /**
   * Whether the score reflects the model alone, the model corrected by the
   * parser, or the layout reader alone (no page went to the model).
   */
  measures: "model" | "model+parser" | "parser" | "unknown" | "none";
}
export interface Verdict {
  metric: BenchMetric;
  scope: string | null;
  provenance: Provenance;
  value: number | null;
  min?: number;
  max?: number;
  verdict: "pass" | "fail" | "not_measured";
}
export interface BenchReport {
  schema: "lh-bench/1";
  provenance: Provenance;
  model: string | null;
  startedAt: string;
  thresholds: { sha256: string; status: BenchThresholds["status"]; declared: string };
  documents: DocumentRow[];
  /** Outcome counts by "<docType>/<variant>" and field name. */
  byField: Record<string, Tally>;
  byKind: Record<FixtureEntry["kind"], OutcomeCounts>;
  totals: OutcomeCounts;
  balances: {
    provenance: Provenance;
    pagesExpected: number;
    pagesTied: number;
    pagesUntiedWarned: number;
    pagesUntiedSilent: number;
    /** Warnings on statement values read right, summed over the documents. */
    falseWarnings: number;
  };
  timing: {
    provenance: Provenance;
    totalMs: number;
    msPerPageP50: number | null;
    msPerPageP95: number | null;
    tokensPerSecond: number | null;
  };
  memory: { provenance: Provenance; peakRamMb: number | null; peakVramMb: number | null } | null;
  proposals: {
    provenance: Provenance;
    lines: number;
    correct: number;
    /** Wrong option, which the proposal never flags. */
    silent: number;
    failed: number;
    /** Where each answer came from: the concept table, the model, or an external answer. */
    bySource: Record<"table" | "local" | "external", { lines: number; correct: number }>;
  } | null;
  classification: { id: Classifier["id"]; provenance: Provenance; counts: OutcomeCounts; failed: boolean }[];
  verdicts: Verdict[];
  verdict: "pass" | "fail";
}

function failureCode(error: unknown) {
  if (error instanceof UnreadableDocumentError) return "unreadable";
  if (error instanceof LlmError) return error.reason;
  return "internal";
}
function percentile(values: number[], p: number) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}
const rate = (n: number, d: number) => (d ? n / d : null);
const ctx = () => ({
  signal: new AbortController().signal,
  progress() {},
  betweenSteps: async () => {},
});

/** Wraps a client to keep a private copy of each raw answer and sample memory. */
function instrument(llm: BenchLlm, sample: () => Promise<void>) {
  const answers: unknown[] = [];
  const client: BenchLlm = {
    provenance: llm.provenance,
    supportsImages: llm.supportsImages,
    usage: llm.usage?.bind(llm),
    async completeJson<T>(request: LlmRequest<T>) {
      try {
        const answer = await llm.completeJson(request);
        answers.push(structuredClone(answer));
        return answer;
      } finally {
        await sample();
      }
    },
  };
  return { client, answers };
}
/** Null when unknown; "none" when no page went to the model (all from the layout). */
function parserChanges(answers: unknown[], out: StatementReadingOutput): number | null | "none" {
  // Header questions are not page readings.
  const raw = answers.filter((a) => (a as StatementReadingOutput).pages);
  if (!raw.length && out.pages.length) return "none";
  if (raw.length !== out.pages.length) return null;
  let changed = 0;
  raw.forEach((answer, i) => {
    const before = (answer as StatementReadingOutput).pages?.[0];
    const after = out.pages[i];
    if (!before) return;
    // The reader writes dates as YYYY-MM-DD and amounts as plain decimals for
    // the app: that is a change of form, not of value.
    const kinds = { date: "date", description: "text", amount: "money", balance: "money" } as const;
    const differ = (kind: ValueKind, x: string | undefined, y: string | undefined) =>
      x === undefined || y === undefined ? x !== y : kind === "text" ? x !== y : !same(kind, x, y);
    for (const key of ["openingBalance", "closingBalance"] as const)
      if (differ("money", before[key], after[key])) changed++;
    const n = Math.max(before.lines.length, after.lines.length);
    for (let j = 0; j < n; j++)
      for (const key of ["date", "description", "amount", "balance"] as const)
        if (differ(kinds[key], before.lines[j]?.[key], after.lines[j]?.[key])) changed++;
  });
  return changed;
}

export async function runBench(options: BenchOptions, deps: BenchDeps): Promise<BenchReport> {
  const { thresholds, sha256 } = options.thresholds;
  const shared = deps.llmFor(null);
  const provenance = shared.provenance;
  const read = deps.read ?? readDocument;
  const propose = deps.propose ?? proposeLine;
  const started = deps.now();
  let peakRam: number | null = null;
  let peakVram: number | null = null;
  const sample = async () => {
    if (!deps.sampleMemory) return;
    const m = await deps.sampleMemory().catch(() => null);
    if (m?.ramMb != null) peakRam = Math.max(peakRam ?? 0, m.ramMb);
    if (m?.vramMb != null) peakVram = Math.max(peakVram ?? 0, m.vramMb);
  };
  await sample();
  const documents: DocumentRow[] = [];
  const byField: Record<string, Tally> = {};
  const byKind = { statement_read: zero(), invoice_read: zero() };
  const totals = zero();
  const balances = { provenance, pagesExpected: 0, pagesTied: 0, pagesUntiedWarned: 0, pagesUntiedSilent: 0, falseWarnings: 0 };
  let tokens = 0;
  let tokenMs = 0;
  for (const entry of options.fixtures) {
    const llm = deps.llmFor(entry);
    if (llm.provenance !== provenance) throw new Error("Mixed provenance");
    const { client, answers } = instrument(llm, sample);
    const bytes = await deps.readBytes(join(options.fixturesDir, entry.file));
    const file: JobFile = { bytes, mimeType: entry.mimeType };
    const tokensBefore = llm.usage?.().completionTokens;
    const t0 = deps.now();
    let reading: Reading | null = null;
    let failure: string | null = null;
    try {
      reading = await read(entry.kind, file, client);
    } catch (error) {
      failure = failureCode(error);
    }
    const ms = Math.max(0, deps.now() - t0);
    const tokensAfter = llm.usage?.().completionTokens;
    const tps =
      tokensBefore !== undefined && tokensAfter !== undefined && ms > 0
        ? (tokensAfter - tokensBefore) / (ms / 1000)
        : null;
    if (tps !== null) {
      tokens += tokensAfter! - tokensBefore!;
      tokenMs += ms;
    }
    await sample();
    const row: DocumentRow = {
      id: entry.id,
      docType: entry.docType,
      variant: entry.variant,
      kind: entry.kind,
      pages: entry.pages,
      ms,
      msPerPage: ms / entry.pages,
      tokensPerSecond: tps,
      failure,
      counts: zero(),
      missingLines: 0,
      inventedLines: 0,
      pagesTied: null,
      expectedWarnings: entry.expectedWarnings.length,
      expectedWarningsRaised: 0,
      falseWarnings: null,
      parserChangedFields: null,
      measures: "none",
    };
    // Pages with movements: a page of terms without a table has none to tie.
    if (entry.kind === "statement_read") balances.pagesExpected += entry.expected.pages.length;
    if (reading && reading.kind === entry.kind) {
      const codes = new Set((reading.output.warnings as AnyWarning[]).map((w) => w.code));
      row.expectedWarningsRaised = entry.expectedWarnings.filter((c) => codes.has(c)).length;
      let fields: Tally;
      if (reading.kind === "statement_read") {
        const s = scoreStatement((entry as StatementFixture).expected, reading.output);
        fields = s.fields;
        row.missingLines = s.missingLines;
        row.inventedLines = s.inventedLines;
        row.pagesTied = s.pagesTied;
        row.falseWarnings = s.falseWarnings;
        balances.falseWarnings += s.falseWarnings;
        balances.pagesTied += s.pagesTied;
        balances.pagesUntiedWarned += s.pagesUntiedWarned;
        balances.pagesUntiedSilent += s.pagesUntiedSilent;
        const changes = parserChanges(answers, reading.output);
        row.parserChangedFields = changes === "none" ? null : changes;
        row.measures =
          changes === "none"
            ? "parser"
            : changes === null
              ? "unknown"
              : changes
                ? "model+parser"
                : "model";
      } else {
        const s = scoreInvoice((entry as InvoiceFixture).expected, reading.output);
        fields = s.fields;
        row.missingLines = s.missingLines;
        row.inventedLines = s.inventedLines;
        row.measures = "model";
      }
      const group = (byField[`${entry.docType}/${entry.variant}`] ??= {});
      for (const [name, counts] of Object.entries(fields)) {
        merge((group[name] ??= zero()), counts);
        merge(row.counts, counts);
      }
      merge(byKind[entry.kind], row.counts);
      merge(totals, row.counts);
    }
    documents.push(row);
  }

  // Line proposals and classification run on the expected lines, so they measure
  // choosing, not reading.
  const rows: (ClassifierRow & { label: { category: Category; optionId: string }; date: string })[] = [];
  for (const entry of options.fixtures)
    if (entry.kind === "statement_read" && entry.variant === "pdf")
      for (const label of entry.labels) {
        const line = entry.expected.pages[label.page - 1].lines[label.line];
        rows.push({
          ref: `${entry.id}#${label.page}.${label.line}`,
          description: line.description,
          amountPence: Number(money(line.amount)),
          date: isoDate(line.date) ?? "2026-01-01",
          label,
        });
      }
  // Every expected line goes through the real line proposal (the local cascade:
  // concept table, then the model). Its answers also feed the "local" classifier.
  let proposals: BenchReport["proposals"] = null;
  const proposed = new Map<string, { optionId: string; source: string }>();
  const limitLines = options.proposalLines ?? rows.length;
  if (limitLines > 0 && rows.length) {
    const bySource = () => ({ lines: 0, correct: 0 });
    proposals = {
      provenance,
      lines: 0,
      correct: 0,
      silent: 0,
      failed: 0,
      bySource: { table: bySource(), local: bySource(), external: bySource() },
    };
    const { client } = instrument(shared, sample);
    for (const row of rows.slice(0, limitLines)) {
      const input: LineProposalInput = {
        line: { date: row.date, description: row.description, amountPence: row.amountPence },
        ownerText: "",
        options: PROPOSAL_OPTIONS.map((o) => ({ ...o })),
        locale: "es",
        privacy: "local",
      };
      proposals.lines++;
      try {
        const answer = await propose(input, { llm: client, ctx: ctx() });
        proposed.set(row.ref, answer);
        const right = answer.optionId === row.label.optionId;
        const source = proposals.bySource[answer.source];
        source.lines++;
        if (right) {
          proposals.correct++;
          source.correct++;
        } else proposals.silent++;
      } catch {
        proposals.failed++;
      }
    }
  }
  const classifiers = options.classifiers ?? [
    tableClassifier(),
    ...(proposals
      ? [
          {
            id: "local",
            provenance,
            async classify(list: ClassifierRow[]) {
              return list.map((row) => {
                const answer = proposed.get(row.ref);
                if (!answer) return { ref: row.ref, category: null, review: true };
                const category = categoryOf(answer.optionId);
                return { ref: row.ref, category, review: CATCH_ALL.test(category) };
              });
            },
          } satisfies Classifier,
        ]
      : []),
    simulatedExternalClassifier((row) => rows.find((r) => r.ref === row.ref)?.label.category ?? null),
  ];
  const classification: BenchReport["classification"] = [];
  for (const classifier of classifiers) {
    const counts = zero();
    let failed = false;
    try {
      const list = rows
        .slice(0, classifier.id === "local" ? limitLines : rows.length)
        .map(({ ref, description, amountPence }) => ({ ref, description, amountPence }));
      const answers = new Map((await classifier.classify(list)).map((a) => [a.ref, a]));
      for (const row of rows.filter((r) => list.some((l) => l.ref === r.ref))) {
        const answer = answers.get(row.ref);
        const truth = row.label.category;
        // An abstention or a catch-all on an expense goes to review: omitted, not wrong.
        if (!answer || answer.category === null || (answer.category === "unclassified" && truth !== "unclassified"))
          add(counts, "omitted");
        else if (answer.category === truth) add(counts, "correct");
        else add(counts, answer.review ? "warned" : "silent");
      }
    } catch {
      failed = true;
    }
    classification.push({ id: classifier.id, provenance: classifier.provenance, counts, failed });
  }

  const perPage = documents.filter((d) => !d.failure).map((d) => d.msPerPage);
  const timing = {
    provenance,
    totalMs: Math.max(0, deps.now() - started),
    msPerPageP50: percentile(perPage, 50),
    msPerPageP95: percentile(perPage, 95),
    tokensPerSecond: tokenMs > 0 ? tokens / (tokenMs / 1000) : null,
  };
  const memory = deps.sampleMemory ? { provenance, peakRamMb: peakRam, peakVramMb: peakVram } : null;
  const expectedWarnings = documents.reduce((s, d) => s + d.expectedWarnings, 0);
  const values: Partial<Record<BenchMetric, number | null>> = {
    "reading.silentErrorRate": rate(totals.silent, totals.total),
    "reading.fieldAccuracy": rate(totals.correct, totals.total),
    "reading.omittedRate": rate(totals.omitted, totals.total),
    "reading.failedDocumentRate": rate(documents.filter((d) => d.failure).length, documents.length),
    "reading.statementPagesTied": rate(balances.pagesTied, balances.pagesExpected),
    "reading.expectedWarningsRaised": rate(documents.reduce((s, d) => s + d.expectedWarningsRaised, 0), expectedWarnings),
    "speed.secondsPerPageP95": timing.msPerPageP95 === null ? null : timing.msPerPageP95 / 1000,
    "memory.peakRamMb": memory?.peakRamMb ?? null,
    "memory.peakVramMb": memory?.peakVramMb ?? null,
    "proposal.accuracy": proposals ? rate(proposals.correct, proposals.lines) : null,
    "proposal.silentRate": proposals ? rate(proposals.silent, proposals.lines) : null,
  };
  const verdicts: Verdict[] = [];
  const judgeLimit = (metric: BenchMetric, scope: string | null, prov: Provenance, value: number | null) => {
    const l = thresholds.limits[metric];
    if (!l) return;
    const verdict =
      value === null
        ? "not_measured"
        : (l.min !== undefined && value < l.min) || (l.max !== undefined && value > l.max)
          ? "fail"
          : "pass";
    verdicts.push({ metric, scope, provenance: prov, value, ...l, verdict });
  };
  for (const metric of BENCH_METRICS)
    if (metric !== "classification.silentRate") judgeLimit(metric, null, provenance, values[metric] ?? null);
  for (const c of classification)
    judgeLimit("classification.silentRate", c.id, c.provenance, c.failed ? null : rate(c.counts.silent, c.counts.total));
  return {
    schema: "lh-bench/1",
    provenance,
    model: options.model ?? null,
    startedAt: new Date(started).toISOString(),
    thresholds: { sha256, status: thresholds.status, declared: thresholds.declared },
    documents,
    byField,
    byKind,
    totals,
    balances,
    timing,
    memory,
    proposals,
    classification,
    verdicts,
    verdict: verdicts.some((v) => v.verdict === "fail") ? "fail" : "pass",
  };
}

const pct = (n: number | null) => (n === null ? "—" : (n * 100).toFixed(1) + " %");
const METRIC_ES: Record<BenchMetric, string> = {
  "reading.silentErrorRate": "Errores silenciosos",
  "reading.fieldAccuracy": "Campos exactos",
  "reading.omittedRate": "Campos omitidos",
  "reading.failedDocumentRate": "Documentos fallidos",
  "reading.statementPagesTied": "Páginas de extracto que cuadran",
  "reading.expectedWarningsRaised": "Avisos esperados emitidos",
  "speed.secondsPerPageP95": "Segundos por página (p95)",
  "memory.peakRamMb": "RAM pico (MB)",
  "memory.peakVramMb": "VRAM pico (MB)",
  "proposal.accuracy": "Propuestas de línea acertadas",
  "proposal.silentRate": "Propuestas de línea erróneas",
  "classification.silentRate": "Clasificación errónea sin revisión",
};
const TAG = { simulated: "[simulado]", measured: "[medido]" } as const;

/** Spanish summary. Holds the same aggregates as the JSON and no document text. */
export function formatBenchReport(report: BenchReport): string {
  const t = report.totals;
  const tag = TAG[report.provenance];
  const out = [
    `LedgerHarbour · Banco de pruebas ${tag}`,
    `Modelo: ${report.model ?? "sin nombre"} · Inicio: ${report.startedAt}`,
    `Umbrales ${report.thresholds.status} (${report.thresholds.declared}), huella ${report.thresholds.sha256.slice(0, 12)}`,
    "",
    `Campos comparados: ${t.total} ${tag}`,
    `  exactos ${t.correct} (${pct(rate(t.correct, t.total))}) · avisados ${t.warned} · SILENCIOSOS ${t.silent} (${pct(rate(t.silent, t.total))}) · omitidos ${t.omitted}`,
    `Páginas de extracto que cuadran: ${report.balances.pagesTied} de ${report.balances.pagesExpected} ${tag}`,
    `Avisos de extracto sobre valores leídos bien: ${report.balances.falseWarnings} ${tag}`,
    "",
    "Documento                         pág   ms/pág  exact  aviso  silen  omit  de más  mide       fallo",
  ];
  for (const d of report.documents)
    out.push(
      [
        d.id.padEnd(33),
        String(d.pages).padStart(3),
        String(Math.round(d.msPerPage)).padStart(8),
        String(d.counts.correct).padStart(6),
        String(d.counts.warned).padStart(6),
        String(d.counts.silent).padStart(6),
        String(d.counts.omitted).padStart(5),
        (d.falseWarnings === null ? "—" : String(d.falseWarnings)).padStart(7),
        " " + d.measures.padEnd(11),
        d.failure ?? "",
      ].join(" "),
    );
  out.push("");
  out.push(
    `Tiempo por página: p50 ${report.timing.msPerPageP50 === null ? "—" : Math.round(report.timing.msPerPageP50) + " ms"}, p95 ${report.timing.msPerPageP95 === null ? "—" : Math.round(report.timing.msPerPageP95) + " ms"} ${tag}`,
  );
  out.push(`Tokens/s: ${report.timing.tokensPerSecond === null ? "no informado" : report.timing.tokensPerSecond.toFixed(1)} ${tag}`);
  out.push(
    report.memory
      ? `Memoria pico: RAM ${report.memory.peakRamMb ?? "—"} MB, VRAM ${report.memory.peakVramMb ?? "—"} MB ${TAG[report.memory.provenance]}`
      : "Memoria: no muestreada",
  );
  if (report.proposals)
    out.push(
      `Propuestas de línea: ${report.proposals.correct}/${report.proposals.lines} acertadas, ${report.proposals.silent} erróneas, ${report.proposals.failed} fallidas; por origen: tabla ${report.proposals.bySource.table.correct}/${report.proposals.bySource.table.lines}, modelo ${report.proposals.bySource.local.correct}/${report.proposals.bySource.local.lines}, externa ${report.proposals.bySource.external.correct}/${report.proposals.bySource.external.lines} ${TAG[report.proposals.provenance]}`,
    );
  for (const c of report.classification)
    out.push(
      `Clasificación ${c.id}: ${c.failed ? "falló" : `${c.counts.correct}/${c.counts.total} exactas, ${c.counts.warned} a revisión, ${c.counts.silent} silenciosas, ${c.counts.omitted} sin categoría`} ${TAG[c.provenance]}`,
    );
  out.push("");
  for (const v of report.verdicts) {
    const absolute = v.metric.endsWith("Mb") || v.metric.startsWith("speed");
    const show = (n: number | null) => (n === null ? "—" : absolute ? n.toFixed(1) : pct(n));
    const limits = [
      v.min !== undefined ? "mín " + show(v.min) : "",
      v.max !== undefined ? "máx " + show(v.max) : "",
    ].filter(Boolean);
    out.push(
      `${v.verdict === "pass" ? "PASA    " : v.verdict === "fail" ? "NO PASA " : "SIN DATO"} ${METRIC_ES[v.metric]}${v.scope ? " · " + v.scope : ""}: ${show(v.value)} (${limits.join(", ")}) ${TAG[v.provenance]}`,
    );
  }
  out.push(`Veredicto: ${report.verdict === "pass" ? "PASA" : "NO PASA"} ${tag}`);
  return out.join("\n");
}
