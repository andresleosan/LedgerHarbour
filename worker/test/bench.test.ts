import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import {
  formatBenchReport,
  judge,
  loadThresholds,
  runBench,
  scoreStatement,
  simulatedExternalClassifier,
  simulatedLlmFactory,
  type BenchDeps,
  type BenchLlm,
  type BenchThresholds,
} from "../src/bench.ts";
import type { InvoiceReading, StatementReadingOutput } from "../src/contract.ts";
import { readDocument } from "../src/pipelines/read.ts";
import { UnreadableDocumentError } from "../src/types.ts";
import { generateFixtures, type FixtureEntry, type GeneratedCorpus } from "../src/fixtures/generate.ts";

let dir: string;
let corpus: GeneratedCorpus;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "lh-bench-test-"));
  corpus = await generateFixtures({ outDir: dir });
}, 120000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const thresholds = async (limits: BenchThresholds["limits"] = {}) => ({
  thresholds: { status: "por acordar" as const, declared: "2026-12-20", limits },
  sha256: "0".repeat(64),
});
function deps(entries: FixtureEntry[], over: Partial<BenchDeps> = {}, tweak?: Parameters<typeof simulatedLlmFactory>[1]): BenchDeps {
  let t = 0;
  return {
    llmFor: simulatedLlmFactory(entries, tweak),
    readBytes: (p) => readFile(p),
    now: () => (t += 100),
    sampleMemory: async () => ({ ramMb: 1000 + (t % 7), vramMb: 5000 }),
    ...over,
  };
}
const pick = (...ids: string[]) => corpus.entries.filter((e) => ids.includes(e.id));

it("the thresholds file in the repo is valid and declared before the run", async () => {
  const loaded = await loadThresholds(join(import.meta.dirname, "..", "fixtures", "bench.thresholds.json"));
  expect(loaded.thresholds.status).toBe("por acordar");
  expect(loaded.sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(Object.keys(loaded.thresholds.limits)).toContain("reading.silentErrorRate");
});

it("judges silent, warned and omitted values apart", () => {
  expect(judge("money", "1,234.50", "1234.5", false)).toBe("correct");
  expect(judge("date", "12 Aug 2026", "12/08/2026", false)).toBe("correct");
  expect(judge("money", "10.00", "11.00", false)).toBe("silent");
  expect(judge("money", "10.00", "11.00", true)).toBe("warned");
  expect(judge("text", "Invented", "", false)).toBe("omitted");
  expect(judge("text", null, "made up", false)).toBe("silent");
});

it("counts warnings on values read right apart, which the field outcomes cannot show", () => {
  const truth: StatementReadingOutput = {
    bankName: "Invented Bank (TEST)",
    accountNumber: "12345678",
    periodStart: "01 March 2026",
    periodEnd: "31 March 2026",
    openingBalance: "100.00",
    closingBalance: "70.00",
    pages: [
      {
        page: 1,
        openingBalance: "100.00",
        closingBalance: "70.00",
        lines: [
          { date: "02 Mar 26", description: "FICT CAFE", amount: "-10.00", balance: "" },
          { date: "03 Mar 26", description: "FICT SHOP", amount: "-20.00", balance: "70.00" },
        ],
      },
    ],
    warnings: [],
  };
  // The same reading in the app's form, with a warning on a right line, one on
  // a wrong line, and one on a page of terms that has nothing on it.
  const got: StatementReadingOutput = {
    ...truth,
    periodStart: "2026-03-01",
    periodEnd: "2026-03-31",
    pages: [
      {
        ...truth.pages[0],
        lines: [
          { date: "2026-03-02", description: "FICT CAFE", amount: "-10.00", balance: "" },
          { date: "2026-03-03", description: "FICT SHOP", amount: "-20.00", balance: "71.00" },
        ],
      },
      { page: 2, openingBalance: "", closingBalance: "", lines: [] },
    ],
    warnings: [
      { page: 1, line: 0, code: "not_in_document" },
      { page: 1, line: 1, code: "not_in_document" },
      { page: 2, line: null, code: "not_in_document" },
    ],
  };
  const score = scoreStatement(truth, got);
  expect(score.falseWarnings).toBe(2);
  expect(score.fields["line.balance"].warned).toBe(1);
  expect(score.fields["line.date"].correct).toBe(2);
});

it("a perfect simulated reading passes, every figure is marked simulated", async () => {
  const report = await runBench(
    { fixtures: corpus.entries, fixturesDir: dir, thresholds: await thresholds({ "reading.silentErrorRate": { max: 0 } }) },
    deps(corpus.entries),
  );
  expect(report.provenance).toBe("simulated");
  expect(report.totals.silent).toBe(0);
  expect(report.documents.filter((d) => d.failure)).toEqual([]);
  expect(report.balances.pagesTied).toBe(report.balances.pagesExpected);
  expect(report.timing.provenance).toBe("simulated");
  expect(report.memory).toEqual({ provenance: "simulated", peakRamMb: expect.any(Number), peakVramMb: 5000 });
  const lines = corpus.entries.reduce((n, e) => n + (e.kind === "statement_read" && e.variant === "pdf" ? e.labels.length : 0), 0);
  expect(report.proposals).toMatchObject({ provenance: "simulated", lines, correct: lines, silent: 0 });
  // The real cascade answers some lines from the concept table and the rest with the model.
  expect(report.proposals!.bySource.table.lines + report.proposals!.bySource.local.lines).toBe(lines);
  expect(report.proposals!.bySource.table.lines).toBeGreaterThan(0);
  // The long invoice loses its lines beyond the contract limit. The model stopped at 20 lines short of the
  // subtotal, so the reader says so with too_many_lines and the missing lines count as warned, not omitted.
  const long = report.documents.find((d) => d.id === "invoice-long")!;
  expect(long.missingLines).toBe(6);
  expect(long.expectedWarningsRaised).toBe(1);
  expect(report.byField["invoice-long/pdf"]["line.net"]).toMatchObject({ omitted: 0, warned: 6 });
  expect(report.verdicts.find((v) => v.metric === "reading.silentErrorRate")).toMatchObject({ verdict: "pass", provenance: "simulated" });
  const text = formatBenchReport(report);
  expect(text).toContain("[simulado]");
  // Only the concept table, which uses no model, is a real measurement here.
  for (const line of text.split("\n").filter((l) => l.includes("[medido]"))) expect(line).toMatch(/\btable\b/);
}, 60000);

it("an unrecognised statement layout measures the model, not the balances parser", async () => {
  const entries = pick("statement-A", "statement-C");
  // The model gets the first description of every page wrong.
  const tweak = (_e: FixtureEntry | null, call: string, answer: unknown) => {
    if (call === "statement_page") (answer as StatementReadingOutput).pages[0].lines[0].description = "WRONG PAYEE";
    return answer;
  };
  const report = await runBench(
    { fixtures: entries, fixturesDir: dir, thresholds: await thresholds(), proposalLines: 0, classifiers: [] },
    deps(entries, {}, tweak),
  );
  const [a, b] = report.documents;
  // Layout A is rebuilt from the PDF text: the model's mistake never reaches the result.
  expect(a.measures).toBe("model+parser");
  expect(a.parserChangedFields).toBe(3);
  expect(a.counts.silent).toBe(0);
  // Layout C (one signed amount column) is not recognised: what the model said is what gets scored.
  expect(b.measures).toBe("model");
  expect(b.parserChangedFields).toBe(0);
  expect(b.counts.silent).toBe(1);
  expect(report.byField["statement-C/pdf"]["line.description"].silent).toBe(1);
});

it("a layout with money-out and money-in columns is read without the model, which only gives the header", async () => {
  const entries = pick("statement-B", "statement-D", "statement-E");
  const calls: string[] = [];
  const tweak = (_e: FixtureEntry | null, call: string, answer: unknown) => {
    calls.push(call);
    return answer;
  };
  const report = await runBench(
    { fixtures: entries, fixturesDir: dir, thresholds: await thresholds(), proposalLines: 0, classifiers: [] },
    deps(entries, {}, tweak),
  );
  expect(calls).toEqual(["statement_header", "statement_header", "statement_header"]);
  for (const row of report.documents) {
    expect(row.measures).toBe("parser");
    expect(row.counts.silent).toBe(0);
    expect(row.counts.warned).toBe(0);
    expect(row.pagesTied).toBe(row.id === "statement-E" ? 5 : row.pages);
    // Nothing read right carries a warning (E: pages that open in the middle of a day).
    expect(row.falseWarnings).toBe(0);
  }
  const e = report.documents.find((d) => d.id === "statement-E")!;
  // Five pages of movements and a last page of terms that adds no rows.
  expect(e.pages).toBe(6);
  expect(e.counts.correct).toBe(e.counts.total);
  expect(e.missingLines + e.inventedLines).toBe(0);
});

it("counts a wrong value with a warning as warned and without one as silent", async () => {
  const [entry] = pick("invoice-gst");
  const expected = (entry as Extract<FixtureEntry, { kind: "invoice_read" }>).expected;
  const reading: InvoiceReading = structuredClone(expected);
  reading.fields.total = "1.00"; // wrong, flagged
  reading.fields.invoiceNumber = "INV-T-0000"; // wrong, not flagged
  reading.fields.dueDate = null; // missing
  reading.warnings = [{ field: "total", code: "sum_mismatch" }];
  const report = await runBench(
    { fixtures: [entry], fixturesDir: dir, thresholds: await thresholds({ "reading.silentErrorRate": { max: 0 } }), proposalLines: 0, classifiers: [] },
    deps([entry], { read: async () => ({ kind: "invoice_read", output: reading }) }),
  );
  const fields = report.byField["invoice-gst/pdf"];
  expect(fields["fields.total"]).toMatchObject({ warned: 1, silent: 0 });
  expect(fields["fields.invoiceNumber"]).toMatchObject({ silent: 1, warned: 0 });
  expect(fields["fields.dueDate"]).toMatchObject({ omitted: 1 });
  expect(report.totals).toMatchObject({ warned: 1, silent: 1, omitted: 1 });
  expect(report.verdict).toBe("fail");
});

it("a failed document keeps its code and the run goes on", async () => {
  const entries = pick("statement-B", "invoice-simple");
  const report = await runBench(
    { fixtures: entries, fixturesDir: dir, thresholds: await thresholds({ "reading.failedDocumentRate": { max: 0.1 } }), proposalLines: 0, classifiers: [] },
    deps(entries, {
      read: async (kind, file, llm) => {
        if (kind === "statement_read") throw new UnreadableDocumentError();
        return readDocument(kind, file, llm);
      },
    }),
  );
  expect(report.documents.map((d) => [d.id, d.failure])).toEqual([
    ["statement-B", "unreadable"],
    ["invoice-simple", null],
  ]);
  // A refusal is loud: it is not a silent error and its fields are not scored.
  expect(report.totals.silent).toBe(0);
  expect(report.byKind.statement_read.total).toBe(0);
  expect(report.balances).toMatchObject({ pagesExpected: 1, pagesTied: 0 });
  expect(report.verdicts.find((v) => v.metric === "reading.failedDocumentRate")).toMatchObject({ value: 0.5, verdict: "fail" });
});

it("classifies the same rows three ways and counts each apart", async () => {
  const entries = pick("statement-A", "statement-B", "statement-C", "statement-D");
  const report = await runBench(
    { fixtures: entries, fixturesDir: dir, thresholds: await thresholds({ "classification.silentRate": { max: 0.02 } }) },
    deps(entries),
  );
  const rows = entries.reduce((s, e) => s + (e.kind === "statement_read" ? e.labels.length : 0), 0);
  const byId = Object.fromEntries(report.classification.map((c) => [c.id, c]));
  expect(Object.keys(byId)).toEqual(["table", "local", "external"]);
  for (const c of report.classification) expect(c.counts.total).toBe(rows);
  expect(byId.table.provenance).toBe("measured");
  expect(byId.table.counts.silent).toBe(0);
  expect(byId.local.provenance).toBe("simulated");
  expect(byId.external.provenance).toBe("simulated");
  expect(byId.local.counts.correct).toBe(rows);
  expect(byId.external.counts.silent).toBe(Math.floor(rows / 9));
  const verdicts = report.verdicts.filter((v) => v.metric === "classification.silentRate");
  expect(verdicts.map((v) => [v.scope, v.verdict])).toEqual([
    ["table", "pass"],
    ["local", "pass"],
    ["external", "fail"],
  ]);
  const external = simulatedExternalClassifier(() => "Travel", 0);
  expect(await external.classify([{ ref: "r", description: "x", amountPence: -1 }])).toEqual([{ ref: "r", category: "Travel", review: false }]);
}, 60000);

it("never mixes a simulated client with a measured one", async () => {
  const entries = pick("invoice-simple");
  const simulated = simulatedLlmFactory(entries);
  const measured: BenchLlm = { ...simulated(entries[0]), provenance: "measured" };
  await expect(
    runBench(
      { fixtures: entries, fixturesDir: dir, thresholds: await thresholds(), proposalLines: 0, classifiers: [] },
      deps(entries, { llmFor: (e) => (e ? measured : simulated(null)) }),
    ),
  ).rejects.toThrow("Mixed provenance");
});

it("the report carries no document text", async () => {
  const report = await runBench(
    { fixtures: corpus.entries, fixturesDir: dir, thresholds: await thresholds() },
    deps(corpus.entries),
  );
  const json = JSON.stringify(report) + formatBenchReport(report);
  for (const entry of corpus.entries) {
    if (entry.kind === "statement_read") {
      for (const value of [entry.expected.bankName, entry.expected.accountNumber, entry.expected.openingBalance])
        expect(json).not.toContain(value);
      for (const line of entry.expected.pages.flatMap((p) => p.lines)) {
        expect(json).not.toContain(line.description);
        expect(json).not.toContain(line.amount);
      }
    } else {
      for (const value of [entry.expected.fields.supplier!, entry.expected.fields.invoiceNumber!, entry.expected.fields.total!])
        expect(json).not.toContain(value);
    }
  }
}, 60000);
