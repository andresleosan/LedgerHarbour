import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadImage } from "@napi-rs/canvas";
import { afterAll, beforeAll, expect, it } from "vitest";
import { formatConsistency, sameReading, unstableValues, wouldEnter, wrongValues, type ConsistencyReport, type Run } from "../src/consistency.ts";
import { invoiceReadingSchema, type InvoiceReading } from "../src/contract.ts";
import { loadPdf } from "../src/documents/pdf.ts";
import { loadFixtures, type GeneratedCorpus } from "../src/fixtures/generate.ts";
import { generateHardFixtures } from "../src/fixtures/hard.ts";
import { variedPapers } from "../src/fixtures/varied.ts";
import { LABELLED_LINES, LINE_OPTIONS } from "../src/fixtures/lines.ts";

let dir: string;
let corpus: GeneratedCorpus;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "lh-hard-test-"));
  corpus = await generateHardFixtures({ outDir: dir, more: variedPapers() });
}, 120000);
afterAll(() => rm(dir, { recursive: true, force: true }));
const entry = (id: string) => corpus.entries.find((e) => e.id === id)!;

it("the hard corpus holds each paper, its photos and truths the contract takes", async () => {
  expect((await loadFixtures(dir)).entries.map((e) => e.id)).toEqual(corpus.entries.map((e) => e.id));
  for (const e of corpus.entries)
    if (e.kind === "invoice_read") invoiceReadingSchema.parse({ ...e.expected, lines: e.expected.lines.slice(0, 20) });
  // The stamp is a drawing: the text layer must not give it away.
  const [page] = await loadPdf(await readFile(join(dir, "invoice-paid-stamp.pdf")));
  expect(page.text).not.toMatch(/paid/i);
  // The turned photo that carries its orientation is upright once decoded; as stored it lies on its side.
  const photo = await loadImage(await readFile(join(dir, "invoice-mixed-gst.photo-exif.jpg")));
  expect(photo.height).toBeGreaterThan(photo.width);
});

const reading = (over: Partial<InvoiceReading> = {}): InvoiceReading => ({
  ...(entry("invoice-mixed-gst").expected as InvoiceReading),
  checks: { evidence: true, secondReader: false, sums: true },
  crossCheck: { readers: ["a", "b"], complete: true, choices: [] },
  ...over,
});
it("tells a wrong value without a warning, and what the app would enter by itself", () => {
  const e = entry("invoice-mixed-gst");
  expect(wrongValues(e, reading())).toEqual([]);
  expect(wouldEnter(e.kind, reading())).toBe(true);
  const fields = { ...reading().fields, total: "154.14" };
  expect(wrongValues(e, reading({ fields }))).toEqual([{ path: "total", truth: "145.14", got: "154.14", warned: false }]);
  const warned = reading({ fields, warnings: [{ field: "total", code: "readers_disagree" }] });
  expect(wrongValues(e, warned)[0].warned).toBe(true);
  expect(wouldEnter(e.kind, warned)).toBe(false);
  expect(wouldEnter(e.kind, reading({ paper: { kind: "invoice", payment: "unsure" } }))).toBe(false);
});

it("follows a value from one repetition to the next, by its meaning", () => {
  expect(sameReading("invoice_read", "invoiceDate", "17 September 2026", "17/09/2026")).toBe(true);
  expect(sameReading("invoice_read", "currencyReference", "£", "GBP")).toBe(true);
  expect(sameReading("statement_read", "p1[0].amount", "-1,204.50", "1204.50")).toBe(false);
  const run = (repeat: number, total: string): Run => ({ id: "x", repeat, first: null, ms: 1000, failure: null, values: { total, supplier: "A" }, wrong: [], warnings: 0, entered: false, proof: "", calls: [], steps: [], loadMs: 0 });
  const runs = [run(1, "10.00"), run(2, "£10.00"), run(3, "16.00")];
  expect(unstableValues(runs, () => "invoice_read")).toEqual([{ id: "x", path: "total", seen: [{ value: "10.00", times: 2 }, { value: "16.00", times: 1 }] }]);
  const report: ConsistencyReport = { schema: "lh-constancia/1", startedAt: "2026-12-23T00:00:00.000Z", models: ["m"], repeats: 3, runs, lines: [] };
  expect(formatConsistency(report, corpus.entries)).toContain("Valores que cambian entre repeticiones: 1 en 1 documentos");
});

it("every labelled line has its right answer among the options", () => {
  const ids = new Set(LINE_OPTIONS.map((o) => o.id));
  expect(new Set(LABELLED_LINES.map((l) => l.id)).size).toBe(LABELLED_LINES.length);
  for (const line of LABELLED_LINES) for (const id of line.right) expect(ids.has(id)).toBe(true);
});
