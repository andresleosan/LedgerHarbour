// Whether the reader is constant. The same invented papers are read several times through the very pipeline that `run`
// uses (two readers, matcher, independent reader, model switch), and every value is followed from one reading to the
// next: what changes, what is wrong without a warning, what the app would have entered by itself, and where the time
// goes. Unlike `bench`, which scores one model once, the result is meant to be compared before and after a change.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { InvoiceReading, StatementReadingOutput } from "./contract.ts";
import { same } from "./double/compare.ts";
import type { AuditStep, JobAudit, ReaderPair } from "./double/types.ts";
import type { FixtureEntry } from "./fixtures/generate.ts";
import { LABELLED_LINES, LINE_OPTIONS } from "./fixtures/lines.ts";
import type { ModelSwitch } from "./model/model-switch.ts";
import { dateForTheApp, sameValue, type ValueKind } from "./pipelines/evidence.ts";
import { FIELD_KIND, LINE_KIND, type FieldKey } from "./pipelines/read.ts";
import { runProgram } from "./programs.ts";
import { LlmError, UnreadableDocumentError, type LlmClient, type LlmRequest, type LogFields, type Logger, type PipelineDeps, type Pipelines } from "./types.ts";

// ------------------------------------------------------------------ values

/** One value of a reading: its name (as in the contract's warnings) and what was read. */
export type Values = Record<string, string>;
const text = (value: unknown) => (value === null || value === undefined ? "" : String(value).trim());

export function valuesOf(kind: FixtureEntry["kind"], output: InvoiceReading | StatementReadingOutput): Values {
  const out: Values = {};
  if (kind === "invoice_read") {
    const o = output as InvoiceReading;
    for (const key of Object.keys(FIELD_KIND) as FieldKey[]) out[key] = text(key === "supplierGstNumber" ? o.supplierGstNumber : o.fields[key]);
    o.lines.forEach((l, i) => {
      for (const key of Object.keys(LINE_KIND) as (keyof typeof LINE_KIND)[]) out[`lines[${i}].${key}`] = text(l[key]);
    });
    out["paper.kind"] = o.paper?.kind ?? "";
    out["paper.payment"] = o.paper?.payment ?? "";
    return out;
  }
  const o = output as StatementReadingOutput;
  for (const key of ["bankName", "accountNumber", "periodStart", "periodEnd", "openingBalance", "closingBalance"] as const) out[key] = text(o[key]);
  for (const page of o.pages)
    page.lines.forEach((l, i) => {
      for (const key of ["date", "description", "amount", "balance"] as const) out[`p${page.page}[${i}].${key}`] = text(l[key]);
    });
  return out;
}

const STATEMENT_KIND: Record<string, ValueKind> = {
  bankName: "text", accountNumber: "identifier", periodStart: "date", periodEnd: "date", openingBalance: "amount", closingBalance: "amount",
  date: "date", description: "text", amount: "amount", balance: "amount",
};
const CURRENCY: Record<string, string> = { "£": "GBP", "€": "EUR", $: "USD" };
const currency = (value: string) => CURRENCY[value.trim()] ?? value.trim().toUpperCase();
/** Whether two readings of a value mean the same in the books. */
export function sameReading(kind: FixtureEntry["kind"], path: string, a: string, b: string): boolean {
  const key = path.split(".").at(-1)!.replace(/^.*\]$/, "");
  if (path.startsWith("paper.")) return a === b;
  const mark = /\d,\d{2}(?!\d)/.test(a + " " + b) && !/\d\.\d{2}(?!\d)/.test(a + " " + b) ? "," : ".";
  if (kind === "statement_read") return sameValue(STATEMENT_KIND[key] ?? "text", a, b, mark);
  if (key === "currencyReference") return currency(a) === currency(b);
  return same(key as FieldKey, key === "quantity" ? (a ? Number(a) : null) : a, key === "quantity" ? (b ? Number(b) : null) : b, mark);
}
/** Whether the reading itself doubts this value. */
function warnedAt(kind: FixtureEntry["kind"], output: InvoiceReading | StatementReadingOutput, path: string) {
  if (kind === "invoice_read") {
    const warnings = (output as InvoiceReading).warnings;
    return warnings.some((w) => w.field === path || w.field === "document" || (path.startsWith("lines[") && w.field === "lines"));
  }
  const at = /^p(\d+)\[(\d+)\]/.exec(path);
  return (output as StatementReadingOutput).warnings.some((w) => (at ? w.page === +at[1] && (w.line === null || w.line === +at[2]) : w.line === null));
}

/**
 * Whether the app would enter this reading without a person: the same rules, on what the reader sends (see autoApprovalBlock
 * in ../../src/modules/invoices/invoice-reading.ts and autoConfirmStatementReading in ../../src/modules/bank/statement-pdf.ts).
 * The app has more doubts of its own (known supplier, duplicates, open year): this is the reader's share.
 */
export function wouldEnter(kind: FixtureEntry["kind"], output: InvoiceReading | StatementReadingOutput): boolean {
  if (output.warnings.length) return false;
  if (kind === "statement_read") {
    const o = output as StatementReadingOutput;
    return o.textEvidence === true || o.independentReading === true;
  }
  const o = output as InvoiceReading;
  const { fields: f, checks, crossCheck } = o;
  if (o.paper?.kind !== "invoice" || o.paper.payment !== "unpaid" || currency(f.currencyReference ?? "") !== "GBP") return false;
  if (crossCheck && (crossCheck.choices.length > 0 || !crossCheck.complete)) return false;
  const agreed = !!crossCheck?.complete && crossCheck.readers.length > 1 && crossCheck.readers[0] !== crossCheck.readers[1];
  if (!checks?.sums || !(checks.evidence || o.independentReading === true || agreed)) return false;
  // A date the app cannot read reaches its books as no date.
  return [f.supplier, f.invoiceNumber, f.total].every((v) => !!v?.trim()) && !!f.invoiceDate && dateForTheApp(f.invoiceDate) === f.invoiceDate.trim();
}

export interface Wrong {
  path: string;
  truth: string;
  got: string;
  warned: boolean;
}
/** Every value that is not the truth. Lines beyond what the contract keeps are not counted. */
export function wrongValues(entry: FixtureEntry, output: InvoiceReading | StatementReadingOutput): Wrong[] {
  const truth = valuesOf(entry.kind, entry.expected);
  const got = valuesOf(entry.kind, output);
  const beyond = (path: string) => /^lines\[(\d+)\]/.test(path) && (entry.rowsAreNotGoods === true || +/\[(\d+)\]/.exec(path)![1] >= 20);
  const paths = [...new Set([...Object.keys(truth), ...Object.keys(got)])].filter((p) => !beyond(p));
  return paths.flatMap((path) => {
    // An older document of the corpus does not say what paper it is.
    if (path.startsWith("paper.") && !truth[path]) return [];
    const [a, b] = [truth[path] ?? "", got[path] ?? ""];
    // A quantity that is only said in the description ("1284 units at 21.40p") may be copied or not.
    if (!a && path.endsWith(".quantity") && truth[path.replace("quantity", "description")]?.split(/[^\d]+/).includes(b)) return [];
    return [a, ...(entry.alsoRight?.[path] ?? [])].some((right) => sameReading(entry.kind, path, right, b)) ? [] : [{ path, truth: a, got: b, warned: path.startsWith("paper.") ? b === "unsure" : warnedAt(entry.kind, output, path) }];
  });
}

// -------------------------------------------------------------------- runs

export interface Call {
  /** Which model answered. */
  by: string;
  /** What it was asked, by the first keys of the answer's schema. */
  asked: string;
  images: number;
  ms: number;
  /** Layers of that model on the card at that moment: another share may answer differently. Null when not told. */
  gpuLayers: number | null;
  /** Of the answer, to see whether the same question gets the same answer. */
  sha256: string | null;
  failure?: string;
}
export interface Run {
  id: string;
  repeat: number;
  /** Model that read first; it changes with what the card already held. */
  first: string | null;
  ms: number;
  failure: string | null;
  values: Values | null;
  wrong: Wrong[];
  warnings: number;
  entered: boolean;
  proof: string;
  calls: Call[];
  steps: Pick<AuditStep, "step" | "by" | "ms" | "ok" | "failure" | "fields" | "settled">[];
  /** Milliseconds loading or changing engines during this document. */
  loadMs: number;
}
export interface LineRun {
  id: string;
  repeat: number;
  optionId: string | null;
  right: boolean;
  agreement: string;
  source: string;
  ms: number;
  failure: string | null;
}
export interface ConsistencyReport {
  schema: "lh-constancia/1";
  startedAt: string;
  models: string[];
  repeats: number;
  runs: Run[];
  lines: LineRun[];
}

const failureOf = (error: unknown) =>
  error instanceof LlmError ? error.reason : error instanceof UnreadableDocumentError ? "unreadable" : error instanceof Error ? "internal: " + error.message.slice(0, 80) : "internal";
const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value) ?? "").digest("hex").slice(0, 16);

/** A client that writes down each question and how it went. `keep` gets the answers, to look at an invented paper by hand. */
export function noted(llm: LlmClient, by: string, calls: Call[], layers: () => number | null, keep?: (call: Call, answer: unknown) => void): LlmClient {
  return {
    supportsImages: llm.supportsImages,
    async completeJson<T>(request: LlmRequest<T>) {
      const started = Date.now();
      const asked = Object.keys((request.schema.properties ?? {}) as object).slice(0, 3).join("+") || "?";
      const call: Call = { by, asked, images: request.images?.length ?? 0, ms: 0, gpuLayers: layers(), sha256: null };
      calls.push(call);
      try {
        const answer = await llm.completeJson(request);
        call.sha256 = sha(answer);
        keep?.(call, answer);
        return answer;
      } catch (error) {
        call.failure = failureOf(error);
        throw error;
      } finally {
        call.ms = Date.now() - started;
      }
    },
  };
}

export interface ConsistencyDeps {
  models: Pick<ModelSwitch, "prepare" | "llmFor" | "modelNameFor" | "readersFor" | "stop">;
  pipelines: Pipelines;
  /** Total time spent loading engines so far, and the layers on the card of the last one. */
  clock: { ms(): number; layers(): number | null };
  readBytes(path: string): Promise<Uint8Array>;
  /** Waits until the card may be used; called before every batch. */
  mayStart(): Promise<void>;
  /** Kept after every document, so a stopped measurement goes on where it was. */
  save(report: ConsistencyReport): Promise<void>;
  say(line: string): void;
  keep?(id: string, repeat: number, call: Call, answer: unknown): void;
}
export interface ConsistencyOptions {
  entries: FixtureEntry[];
  dir: string;
  repeats: number;
  /** Also ask for the category of the invented bank lines. */
  lines: boolean;
  /** Longest the models stay on the card in a row; then they leave it for `restMs`. */
  batchMs: number;
  restMs: number;
  before: ConsistencyReport | null;
}

export async function measureConsistency(o: ConsistencyOptions, d: ConsistencyDeps): Promise<ConsistencyReport> {
  const report: ConsistencyReport = o.before ?? { schema: "lh-constancia/1", startedAt: new Date().toISOString(), models: [], repeats: o.repeats, runs: [], lines: [] };
  report.repeats = Math.max(report.repeats, o.repeats);
  let until = 0;
  const batch = async () => {
    if (Date.now() < until) return;
    if (until) {
      await d.models.stop();
      d.say("Tanda terminada: tarjeta libre " + Math.round(o.restMs / 1000) + " s.");
      await new Promise((done) => setTimeout(done, o.restMs));
    }
    await d.mayStart();
    until = Date.now() + o.batchMs;
  };
  const ctx = () => ({ signal: new AbortController().signal, progress() {}, betweenSteps: async () => {} });
  try {
    for (let repeat = 1; repeat <= o.repeats; repeat++)
      for (const entry of o.entries) {
        if (report.runs.some((r) => r.id === entry.id && r.repeat === repeat)) continue;
        await batch();
        const run = await readOnce(entry, repeat, o, d, ctx());
        report.models = [...new Set([...report.models, ...run.calls.map((c) => c.by)])];
        report.runs.push(run);
        await d.save(report);
        d.say(
          `${entry.id} #${repeat}: ${(run.ms / 1000).toFixed(1)} s, ${run.failure ?? `${run.wrong.length} mal (${run.wrong.filter((w) => !w.warned).length} sin aviso), ${run.warnings} avisos, ${run.entered ? "ENTRA SOLA" : "espera"}`}`,
        );
      }
    if (o.lines)
      for (let repeat = 1; repeat <= o.repeats; repeat++)
        for (const [i, line] of LABELLED_LINES.entries()) {
          if (report.lines.some((r) => r.id === line.id && r.repeat === repeat)) continue;
          await batch();
          const started = Date.now();
          const run: LineRun = { id: line.id, repeat, optionId: null, right: false, agreement: "", source: "", ms: 0, failure: null };
          try {
            await d.models.prepare("line_proposal");
            const answer = await d.pipelines.line_proposal(
              {
                line: { date: `2026-09-${String((i % 28) + 1).padStart(2, "0")}`, description: line.description, amountPence: line.pence },
                ownerText: "", options: LINE_OPTIONS.map((option) => ({ ...option })), locale: "es", privacy: "local",
              },
              { llm: d.models.llmFor("line_proposal"), ctx: ctx() },
            );
            Object.assign(run, { optionId: answer.optionId, right: line.right.includes(answer.optionId), agreement: answer.agreement ?? "", source: answer.source });
          } catch (error) {
            run.failure = failureOf(error);
          }
          run.ms = Date.now() - started;
          report.lines.push(run);
          await d.save(report);
        }
  } finally {
    await d.models.stop();
  }
  return report;
}

async function readOnce(entry: FixtureEntry, repeat: number, o: ConsistencyOptions, d: ConsistencyDeps, ctx: PipelineDeps["ctx"]): Promise<Run> {
  const run: Run = { id: entry.id, repeat, first: null, ms: 0, failure: null, values: null, wrong: [], warnings: 0, entered: false, proof: "", calls: [], steps: [], loadMs: 0 };
  const audit: JobAudit = {
    step: ({ step, by, ms, ok, failure, fields, settled }) => void run.steps.push({ step, by, ms, ok, ...(failure ? { failure } : {}), ...(fields ? { fields } : {}), ...(settled ? { settled } : {}) }),
    close: () => undefined,
  };
  const keep = d.keep && ((call: Call, answer: unknown) => d.keep!(entry.id, repeat, call, answer));
  const file = { bytes: await d.readBytes(join(o.dir, entry.file)), mimeType: entry.mimeType };
  const loaded = d.clock.ms();
  const started = Date.now();
  try {
    let output: InvoiceReading | StatementReadingOutput;
    const pair = d.models.readersFor(entry.kind);
    if (pair) run.first = pair.nameOf(pair.order()[0]);
    else run.first = (await d.models.prepare(entry.kind)).name;
    const readers: ReaderPair | null = pair && {
      nameOf: (role) => pair.nameOf(role),
      order: () => pair.order(),
      use: (role, work, signal) => pair.use(role, (llm) => work(noted(llm, pair.nameOf(role), run.calls, d.clock.layers, keep)), signal),
    };
    const deps: PipelineDeps = { llm: noted(d.models.llmFor(entry.kind), d.models.modelNameFor(entry.kind), run.calls, d.clock.layers, keep), ctx, readers, audit };
    if (entry.kind === "invoice_read") {
      const reading = (output = await d.pipelines.invoice_read(file, deps));
      run.proof = [reading.checks?.evidence && "texto", reading.independentReading && "independiente", reading.crossCheck?.complete && !reading.crossCheck.choices.length && "dos lectores", reading.checks?.sums && "sumas"].filter(Boolean).join("+");
    } else {
      const reading = (output = await d.pipelines.statement_read(file, deps));
      run.proof = [reading.textEvidence && "texto", reading.independentReading && "independiente"].filter(Boolean).join("+");
    }
    run.values = valuesOf(entry.kind, output);
    run.wrong = wrongValues(entry, output);
    run.warnings = output.warnings.length;
    run.entered = wouldEnter(entry.kind, output);
  } catch (error) {
    run.failure = failureOf(error);
  }
  run.ms = Date.now() - started;
  run.loadMs = d.clock.ms() - loaded;
  return run;
}

// ----------------------------------------------------------------- summary

export interface Unstable {
  id: string;
  path: string;
  /** Different values seen, the most frequent first. */
  seen: { value: string; times: number }[];
}
/** Values that were not the same in every repetition of one file. */
export function unstableValues(runs: Run[], kindOf: (id: string) => FixtureEntry["kind"]): Unstable[] {
  const out: Unstable[] = [];
  for (const id of new Set(runs.map((r) => r.id))) {
    const own = runs.filter((r) => r.id === id && r.values);
    for (const path of new Set(own.flatMap((r) => Object.keys(r.values!)))) {
      const seen: Unstable["seen"] = [];
      for (const { values } of own) {
        const value = values![path] ?? "";
        const known = seen.find((s) => sameReading(kindOf(id), path, s.value, value));
        if (known) known.times++;
        else seen.push({ value, times: 1 });
      }
      if (seen.length > 1) out.push({ id, path, seen: seen.sort((a, b) => b.times - a.times) });
    }
  }
  return out;
}
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

export function formatConsistency(report: ConsistencyReport, entries: FixtureEntry[]): string {
  const kindOf = (id: string) => entries.find((e) => e.id === id)?.kind ?? "invoice_read";
  const waits = (id: string) => entries.find((e) => e.id === id)?.mustWait;
  const { runs, lines } = report;
  const unstable = unstableValues(runs, kindOf);
  const silent = (r: Run) => r.wrong.filter((w) => !w.warned && !w.path.startsWith("paper."));
  const wrongIn = runs.filter((r) => r.entered && (r.wrong.length > 0 || waits(r.id)));
  const out = [
    "LedgerHarbour · Constancia del lector [medido]",
    `Modelos: ${report.models.join(" · ")} · Inicio: ${report.startedAt}`,
    `Lecturas: ${runs.length} de ${new Set(runs.map((r) => r.id)).size} documentos (hasta ${report.repeats} de cada uno), ${runs.filter((r) => r.failure).length} fallidas`,
    `Con algún valor mal SIN aviso: ${runs.filter((r) => silent(r).length).length} · entrarían solas: ${runs.filter((r) => r.entered).length}, de ellas MAL: ${wrongIn.length}`,
    `Valores que cambian entre repeticiones: ${unstable.length} en ${new Set(unstable.map((u) => u.id)).size} documentos`,
    "",
    "Documento                                 n   s (med)  carga  mal/lect  sin aviso  entra  cambian  prueba",
  ];
  for (const id of new Set(runs.map((r) => r.id))) {
    const own = runs.filter((r) => r.id === id);
    out.push(
      [
        id.padEnd(40), String(own.length).padStart(2), (median(own.map((r) => r.ms)) / 1000).toFixed(1).padStart(8), (median(own.map((r) => r.loadMs)) / 1000).toFixed(1).padStart(6),
        own.map((r) => (r.failure ? "F" : r.wrong.length)).join(",").padStart(9), own.map((r) => silent(r).length).join(",").padStart(10),
        own.map((r) => (r.entered ? "sí" : "no")).join(",").padStart(8), String(unstable.filter((u) => u.id === id).length).padStart(6), " " + [...new Set(own.map((r) => r.proof || "—"))].join(" | "),
      ].join(" "),
    );
  }
  if (lines.length) {
    const ids = [...new Set(lines.map((l) => l.id))];
    const changing = ids.filter((id) => new Set(lines.filter((l) => l.id === id).map((l) => l.optionId)).size > 1);
    out.push("", `Categorías: ${lines.filter((l) => l.right).length}/${lines.length} aciertos en ${ids.length} líneas; cambian entre repeticiones: ${changing.length}; mediana ${(median(lines.map((l) => l.ms)) / 1000).toFixed(1)} s`);
    for (const id of ids.filter((id) => lines.some((l) => l.id === id && !l.right)))
      out.push("  mal: " + id + " → " + lines.filter((l) => l.id === id).map((l) => `${l.optionId ?? l.failure} (${l.agreement})`).join(", "));
  }
  return out.join("\n");
}

// ----------------------------------------------------------------- the card

/** Process ids of every llama-server on this PC, whoever started it. */
export function llamaServers(tasklist = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tasklist.exe")): Promise<number[]> {
  return new Promise((done) =>
    runProgram(tasklist, ["/FI", "IMAGENAME eq llama-server.exe", "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 20_000 }, (error, out) =>
      done(error ? [] : [...out.matchAll(/"llama-server\.exe","(\d+)"/gi)].map((m) => +m[1])),
    ),
  );
}
/** Adds up what loading engines took, from the log's own events. */
export function loadClock(log: Logger): { log: Logger; ms(): number; layers(): number | null } {
  let total = 0;
  let layers: number | null = null;
  const note = (event: string, fields: LogFields | undefined) => {
    // The matcher loads on the CPU while another model reads: nobody waits for it.
    if (!/(^|_)model_ready$/.test(event) || event.startsWith("matcher_")) return;
    if (typeof fields?.ms === "number") total += fields.ms;
    if (event === "model_ready" && typeof fields?.gpuLayers === "number") layers = fields.gpuLayers;
  };
  return {
    log: { info: (event, fields) => (note(event, fields), log.info(event, fields)), warn: (event, fields) => log.warn(event, fields) },
    ms: () => total,
    layers: () => layers,
  };
}
export async function loadReport(path: string): Promise<ConsistencyReport | null> {
  try {
    const report = JSON.parse(await readFile(path, "utf8")) as ConsistencyReport;
    return report.schema === "lh-constancia/1" ? report : null;
  } catch {
    return null;
  }
}
export const saveReport = (path: string, report: ConsistencyReport) => writeFile(path, JSON.stringify(report, null, 1) + "\n");
