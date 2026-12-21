import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { invoiceReadingSchema, statementReadingSchema } from "../src/contract.ts";
import { loadPdf } from "../src/documents/pdf.ts";
import {
  generateFixtures,
  loadFixtures,
  type GeneratedCorpus,
} from "../src/fixtures/generate.ts";

let dir: string;
let corpus: GeneratedCorpus;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "lh-fixtures-test-"));
  corpus = await generateFixtures({ outDir: join(dir, "a") });
}, 120000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const pence = (s: string) => {
  const n = Number(s.replace(/,/g, ""));
  return Math.round(n * 100);
};

it("the same seed gives the same files, another seed does not", async () => {
  const again = await generateFixtures({ outDir: join(dir, "b") });
  expect(again.hashes).toEqual(corpus.hashes);
  const other = await generateFixtures({ outDir: join(dir, "c"), seed: 7, images: false });
  expect(other.hashes["statement-A.pdf"]).not.toBe(corpus.hashes["statement-A.pdf"]);
}, 120000);

it("has the planned variety", () => {
  const ids = corpus.entries.map((e) => e.id);
  expect(ids).toEqual(
    expect.arrayContaining([
      "statement-A",
      "statement-B",
      "statement-C",
      "statement-D",
      "statement-E",
      "invoice-simple",
      "invoice-gst",
      "invoice-long",
      "invoice-receipt",
    ]),
  );
  expect(corpus.entries.some((e) => e.kind === "statement_read" && e.pages > 1)).toBe(true);
  const long = corpus.entries.find((e) => e.id === "invoice-long")!;
  expect(long.kind).toBe("invoice_read");
  expect(long.pages).toBeGreaterThan(1);
  expect((long.expected as { lines: unknown[] }).lines.length).toBeGreaterThan(20);
  expect(long.expectedWarnings).toEqual(["too_many_lines"]);
  const jpegs = corpus.entries.filter((e) => e.mimeType === "image/jpeg");
  expect(jpegs.map((e) => e.variant).sort()).toEqual([
    ...Array(3).fill("jpeg-clean"),
    ...Array(3).fill("jpeg-degraded"),
  ]);
});

it("every truth follows the contract, except lines beyond the limit", () => {
  for (const entry of corpus.entries) {
    if (entry.kind === "statement_read") statementReadingSchema.parse(entry.expected);
    else {
      const capped = { ...entry.expected, lines: entry.expected.lines.slice(0, 20) };
      invoiceReadingSchema.parse(capped);
      expect(entry.expected.textLayer).toBe(entry.mimeType === "application/pdf");
    }
  }
});

it("every statement ties on every page and across pages", () => {
  for (const entry of corpus.entries) {
    if (entry.kind !== "statement_read") continue;
    let previous: number | null = null;
    for (const page of entry.expected.pages) {
      const sum = page.lines.reduce((s, l) => s + pence(l.amount), 0);
      const opening = page.openingBalance ? pence(page.openingBalance) : previous!;
      expect(opening + sum).toBe(pence(page.closingBalance));
      if (previous !== null && page.openingBalance) expect(opening).toBe(previous);
      previous = pence(page.closingBalance);
    }
    expect(entry.labels.length).toBe(entry.expected.pages.reduce((s, p) => s + p.lines.length, 0));
  }
});

it("statement E has the current-account layout: days, multi-row details, overdraft, summary", async () => {
  const entry = corpus.entries.find((e) => e.id === "statement-E")!;
  if (entry.kind !== "statement_read") throw new Error("not a statement");
  expect(entry.pages).toBeGreaterThanOrEqual(4);
  expect(entry.pages).toBeLessThanOrEqual(6);
  const lines = entry.expected.pages.flatMap((p) => p.lines);
  // Several movements share a day and a single printed balance.
  expect(lines.some((l, i) => i > 0 && l.date === lines[i - 1].date && !lines[i - 1].balance)).toBe(true);
  expect(lines.some((l) => l.amount.startsWith("-")) && lines.some((l) => !l.amount.startsWith("-"))).toBe(true);
  expect(lines.some((l) => l.balance.startsWith("-"))).toBe(true);
  expect(lines.some((l) => / @ \d\.\d{4} /.test(l.description))).toBe(true);
  expect(entry.expected.openingBalance.startsWith("-")).toBe(true);
  expect(entry.expected.periodStart).toMatch(/^\d{2} [A-Z][a-z]+ \d{4}$/);
  const pages = await loadPdf(await readFile(join(corpus.outDir, entry.file)));
  // Paid out, Paid in and Balance are separate cells at different positions.
  const header = pages[0].rows!.find((r) => r.cells.some((c) => c.text === "Paid out"))!;
  const xs = ["Paid out", "Paid in", "Balance"].map((t) => header.cells.find((c) => c.text === t)!.x);
  expect(xs[0]).toBeLessThan(xs[1]);
  expect(xs[1]).toBeLessThan(xs[2]);
  expect(pages[0].text).toMatch(/^Opening balance|   Opening balance   [\d,.]+   D$/m);
  const tables = pages.slice(0, entry.expected.pages.length);
  expect(tables.every((p) => /BALANCE BROUGHT FORWARD/.test(p.text!) && /BALANCE CARRIED FORWARD/.test(p.text!))).toBe(true);
  // What a real statement of this kind showed: a heading with its letters spaced
  // apart, a lone mark under it on page 1, a day running on to pages 2 and 4
  // (undated BROUGHT FORWARD), the period as "DD Month to DD Month YYYY", and a
  // last page of terms without a table whose prose holds "8.00am to 8.00" and "1.25%".
  expect(pages[0].text).toContain("Pay m e nt t y pe and de t ails");
  const below = pages[0].rows!.findIndex((r) => r.cells.some((c) => c.text === "Paid out")) + 1;
  expect(pages[0].rows![below].cells.map((c) => c.text)).toEqual(["v"]);
  for (const p of [1, 3]) expect(pages[p].text).toMatch(/^BALANCE BROUGHT FORWARD/m);
  expect(pages).toHaveLength(entry.expected.pages.length + 1);
  expect(pages[0].text).toMatch(/^\d{2} [A-Z][a-z]+ to \d{2} [A-Z][a-z]+ \d{4}$/m);
  expect(pages.at(-1)!.text).not.toMatch(/FORWARD|Paid out/);
  expect(pages.at(-1)!.text).toContain("8.00am to 8.00 pm");
  expect(pages.at(-1)!.text).toContain("1.25%");
});

it("invoice totals add up", () => {
  for (const entry of corpus.entries) {
    if (entry.kind !== "invoice_read") continue;
    const f = entry.expected.fields;
    const net = entry.expected.lines.reduce((s, l) => s + pence(l.net!), 0);
    expect(net).toBe(pence(f.subtotal!));
    expect(pence(f.subtotal!) + (f.taxAmount ? pence(f.taxAmount) : 0)).toBe(pence(f.total!));
  }
});

it("PDFs keep a usable text layer and JPEGs are real images", async () => {
  for (const entry of corpus.entries) {
    const bytes = await readFile(join(corpus.outDir, entry.file));
    if (entry.mimeType === "image/jpeg") {
      expect(bytes.subarray(0, 3).toString("hex")).toBe("ffd8ff");
      continue;
    }
    const pages = await loadPdf(bytes);
    expect(pages.length).toBe(entry.pages);
    expect(pages.every((p) => p.text !== null)).toBe(true);
  }
  const [a] = await loadPdf(await readFile(join(corpus.outDir, "statement-A.pdf")));
  expect(a.text).toMatch(/^Date\s+Description\s+Amount\s+Balance$/m);
});

it("writes each truth next to its document and reads the corpus back", async () => {
  const loaded = await loadFixtures(corpus.outDir);
  expect(loaded.entries).toEqual(corpus.entries);
  for (const entry of corpus.entries)
    expect(JSON.parse(await readFile(join(corpus.outDir, entry.id + ".truth.json"), "utf8")).id).toBe(entry.id);
  // A corpus written by an older generator is not taken as today's: the bench regenerates it.
  const old = await mkdtemp(join(tmpdir(), "lh-old-corpus-"));
  try {
    await writeFile(join(old, "corpus.json"), JSON.stringify({ seed: corpus.seed, entries: [] }));
    await expect(loadFixtures(old)).rejects.toThrow("fixtures_outdated");
  } finally {
    await rm(old, { recursive: true, force: true });
  }
});

it("uses only invented names", () => {
  const text = JSON.stringify(corpus.entries);
  for (const entry of corpus.entries) {
    const name = entry.kind === "statement_read" ? entry.expected.bankName : entry.expected.fields.supplier!;
    expect(name).toMatch(/TEST/);
  }
  expect(text).not.toMatch(/\b(barclays|hsbc|lloyds|natwest|santander|rbs|jersey)\b/i);
});
