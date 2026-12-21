// Deterministic invented documents with their expected reading. Every name, bank,
// account and amount is made up. Binaries go to an output folder outside the repo.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InvoiceReading, StatementReadingOutput } from "../contract.ts";
import { degradeToJpeg, renderFirstPage } from "./images.ts";

export const FIXTURE_SEED = 20260820;
export const CATEGORIES = [
  "Office expenses",
  "Travel",
  "Utilities",
  "Professional services",
  "Other expenses",
  "unclassified",
] as const;
export type Category = (typeof CATEGORIES)[number];
/** Options offered to the line proposal, all invented. */
export const PROPOSAL_OPTIONS = [
  { id: "cat-office", kind: "category", label: "Office expenses" },
  { id: "cat-travel", kind: "category", label: "Travel" },
  { id: "cat-utilities", kind: "category", label: "Utilities" },
  { id: "cat-professional", kind: "category", label: "Professional services" },
  { id: "cat-other", kind: "category", label: "Other expenses" },
  { id: "owner-in", kind: "owner_in", label: "Money from the owner" },
  { id: "transfer", kind: "transfer", label: "Transfer between own accounts" },
] as const;
export type ProposalOptionId = (typeof PROPOSAL_OPTIONS)[number]["id"];

export type StatementLayout = "A" | "B" | "C" | "D";
export type FixtureVariant = "pdf" | "jpeg-clean" | "jpeg-degraded";
export interface LineLabel {
  /** From 1, as in the reading. */
  page: number;
  /** Index within the page. */
  line: number;
  category: Category;
  optionId: ProposalOptionId;
}
interface FixtureBase {
  id: string;
  /** Kind and layout without the variant, e.g. "statement-A" or "invoice-gst". */
  docType: string;
  variant: FixtureVariant;
  mimeType: "application/pdf" | "image/jpeg";
  /** File name inside the output folder. */
  file: string;
  pages: number;
  /** Warning codes a careful reader is expected to raise. */
  expectedWarnings: string[];
}
export interface StatementFixture extends FixtureBase {
  kind: "statement_read";
  layout: StatementLayout;
  /** Whether balances.ts recognises the printed layout. */
  parserLayout: boolean;
  expected: StatementReadingOutput;
  labels: LineLabel[];
}
export interface InvoiceFixture extends FixtureBase {
  kind: "invoice_read";
  layout: "simple" | "gst" | "long" | "receipt";
  /** May hold more lines than the contract allows; see expectedWarnings. */
  expected: InvoiceReading;
}
export type FixtureEntry = StatementFixture | InvoiceFixture;
export interface GenerateOptions {
  outDir?: string;
  seed?: number;
  /** Also write JPEG variants (default true; they take a few seconds). */
  images?: boolean;
}
export interface GeneratedCorpus {
  outDir: string;
  seed: number;
  entries: FixtureEntry[];
  /** sha256 of every written file, by file name. */
  hashes: Record<string, string>;
}

export function defaultFixturesDir() {
  return join(tmpdir(), "lh-reader-fixtures");
}

function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)],
  };
}
type Rng = ReturnType<typeof prng>;

export function formatPence(pence: number) {
  const abs = Math.abs(pence);
  const pounds = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (pence < 0 ? "-" : "") + pounds + "." + String(abs % 100).padStart(2, "0");
}
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const numeric = (day: number, month: number) =>
  `${String(day).padStart(2, "0")}/${String(month).padStart(2, "0")}/2026`;
const spelled = (day: number, month: number) =>
  `${day} ${MONTHS[month - 1]} 2026`;

// Invented payees; none is a real business.
const PAYEES: { text: string; category: Category; optionId: ProposalOptionId; income?: boolean }[] = [
  { text: "QUILLNOOK STATIONERY TESTVILLE", category: "Office expenses", optionId: "cat-office" },
  { text: "INKWELL FICT PRINTER PAPER", category: "Office expenses", optionId: "cat-office" },
  { text: "FICTIA RAIL TICKET OFFICE", category: "Travel", optionId: "cat-travel" },
  { text: "GULLHAVEN TAXI TEST", category: "Travel", optionId: "cat-travel" },
  { text: "GRIDWATT ELECTRICITY FICT", category: "Utilities", optionId: "cat-utilities" },
  { text: "CLEARSPRING WATER BILL TEST", category: "Utilities", optionId: "cat-utilities" },
  { text: "BRAMBLE AND QUILL SOLICITORS FICT", category: "Professional services", optionId: "cat-professional" },
  { text: "LEDGERLY BOOKKEEPING TEST", category: "Professional services", optionId: "cat-professional" },
  { text: "ODDMENTS SUNDRY STORE FICT", category: "Other expenses", optionId: "cat-other" },
  { text: "TRANSFER FROM FICT SAVINGS", category: "unclassified", optionId: "transfer", income: true },
  { text: "OWNER FUNDS INTRO TEST", category: "unclassified", optionId: "owner-in", income: true },
];

const FIXED_DATE = new Date(Date.UTC(2026, 7, 20, 12, 0, 0));
async function makePdf(
  size: [number, number],
  pages: ((doc: PDFKit.PDFDocument) => void)[],
) {
  // pdfkit is a development dependency: loaded only when documents are generated,
  // so the other commands run without it.
  const { default: PDFDocument } = await import("pdfkit");
  const doc = new PDFDocument({
    size,
    margin: 24,
    autoFirstPage: false,
    info: {
      Title: "Invented test document",
      Author: "lh-reader fixtures",
      Producer: "lh-reader fixtures",
      Creator: "lh-reader fixtures",
      CreationDate: FIXED_DATE,
    },
  });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  for (const draw of pages) {
    doc.addPage({ size, margin: 24 });
    doc.font("Helvetica").fontSize(9);
    draw(doc);
  }
  doc.end();
  await done;
  return Buffer.concat(chunks);
}
const put = (doc: PDFKit.PDFDocument, text: string, x: number, y: number) =>
  doc.text(text, x, y, { lineBreak: false });

// ---------- statements ----------

interface Movement {
  day: number;
  text: string;
  pence: number;
  balance: number;
  label: Omit<LineLabel, "page" | "line">;
}
function movements(rng: Rng, count: number, start: number, firstDay: number) {
  const list: Movement[] = [];
  let balance = start;
  let day = firstDay;
  for (let i = 0; i < count; i++) {
    const payee =
      balance < 60000 || rng.next() < 0.18
        ? rng.pick(PAYEES.filter((p) => p.income))
        : rng.pick(PAYEES.filter((p) => !p.income));
    const pence = payee.income ? rng.int(10000, 250000) : -rng.int(300, 90000);
    balance += pence;
    day = Math.min(28, day + rng.int(0, 2));
    list.push({
      day,
      text: payee.text + " " + rng.int(100, 999),
      pence,
      balance,
      label: { category: payee.category, optionId: payee.optionId },
    });
  }
  return list;
}

const BANKS: Record<StatementLayout, string> = {
  A: "Gullhaven Fictional Bank (TEST)",
  B: "Banco Inventado Gaviota (TEST)",
  C: "Kestrelmoor Imaginary Savings (TEST)",
  D: "Puffin Rock Pretend Bank (TEST)",
};

async function statement(
  rng: Rng,
  layout: StatementLayout,
  pageCount: number,
  month: number,
): Promise<{ bytes: Buffer; expected: StatementReadingOutput; labels: LineLabel[] }> {
  const bankName = BANKS[layout];
  const accountNumber = `FICT-${rng.int(1000, 9999)}-${rng.int(1000, 9999)}`;
  const holder = "Invented Holder Ltd (TEST)";
  const dateOf = layout === "A" || layout === "B" ? numeric : spelled;
  const periodStart = dateOf(1, month);
  const periodEnd = dateOf(28, month);
  let opening = rng.int(150000, 900000);
  const firstOpening = opening;
  const pages: StatementReadingOutput["pages"] = [];
  const labels: LineLabel[] = [];
  const draws: ((doc: PDFKit.PDFDocument) => void)[] = [];
  let day = 1;
  for (let p = 1; p <= pageCount; p++) {
    const list = movements(rng, rng.int(7, 12), opening, day);
    day = list.at(-1)!.day;
    const closing = list.at(-1)!.balance;
    const pageOpening = opening;
    list.forEach((m, i) => labels.push({ page: p, line: i, ...m.label }));
    const showOpening = layout !== "D" || p === 1;
    pages.push({
      page: p,
      openingBalance: showOpening ? formatPence(pageOpening) : "",
      closingBalance: formatPence(closing),
      lines: list.map((m) => ({
        date: dateOf(m.day, month),
        description: m.text,
        amount: formatPence(m.pence),
        balance: layout === "D" ? "" : formatPence(m.balance),
      })),
    });
    draws.push((doc) => {
      put(doc, bankName, 40, 40);
      put(doc, holder, 40, 54);
      put(doc, `Account ${accountNumber}`, 40, 68);
      put(doc, `Statement period ${periodStart} to ${periodEnd}`, 40, 82);
      put(doc, `Page ${p} of ${pageCount}`, 470, 40);
      let y = 110;
      if (layout === "A") {
        put(doc, "Opening balance", 40, y);
        put(doc, formatPence(pageOpening), 470, y);
        y += 20;
        put(doc, "Date", 40, y);
        put(doc, "Description", 110, y);
        put(doc, "Amount", 390, y);
        put(doc, "Balance", 470, y);
        for (const m of list) {
          y += 14;
          put(doc, dateOf(m.day, month), 40, y);
          put(doc, m.text, 110, y);
          put(doc, formatPence(m.pence), 390, y);
          put(doc, formatPence(m.balance), 470, y);
        }
        y += 20;
        put(doc, "Closing balance", 40, y);
        put(doc, formatPence(closing), 470, y);
      } else if (layout === "B") {
        put(doc, "Balance brought forward", 40, y);
        put(doc, formatPence(pageOpening), 490, y);
        y += 20;
        put(doc, "Date", 40, y);
        put(doc, "Description", 105, y);
        put(doc, "Paid out", 330, y);
        put(doc, "Paid in", 410, y);
        put(doc, "Balance", 490, y);
        for (const m of list) {
          y += 14;
          put(doc, dateOf(m.day, month), 40, y);
          put(doc, m.text, 105, y);
          put(doc, formatPence(Math.abs(m.pence)), m.pence < 0 ? 330 : 410, y);
          put(doc, formatPence(m.balance), 490, y);
        }
        y += 20;
        put(doc, "Balance carried forward", 40, y);
        put(doc, formatPence(closing), 490, y);
      } else if (layout === "C") {
        put(doc, "Brought forward", 40, y);
        put(doc, formatPence(pageOpening), 480, y);
        y += 20;
        put(doc, "Date", 40, y);
        put(doc, "Details", 100, y);
        put(doc, "Amount", 390, y);
        put(doc, "Balance", 480, y);
        for (const m of list) {
          y += 16;
          const words = m.text.split(" ");
          const half = Math.ceil(words.length / 2);
          put(doc, `${m.day} ${MONTHS[month - 1]}`, 40, y);
          put(doc, words.slice(0, half).join(" "), 100, y);
          put(doc, formatPence(m.pence), 390, y);
          put(doc, formatPence(m.balance), 480, y);
          y += 11;
          put(doc, "2026", 40, y);
          put(doc, words.slice(half).join(" "), 100, y);
        }
        y += 20;
        put(doc, "Carried forward", 40, y);
        put(doc, formatPence(closing), 480, y);
      } else {
        if (p === 1) {
          put(doc, "Opening balance", 40, y);
          put(doc, formatPence(pageOpening), 470, y);
          y += 20;
        }
        put(doc, "Date", 40, y);
        put(doc, "Description", 120, y);
        put(doc, "Money out", 380, y);
        put(doc, "Money in", 470, y);
        for (const m of list) {
          y += 14;
          put(doc, dateOf(m.day, month), 40, y);
          put(doc, m.text, 120, y);
          put(doc, formatPence(Math.abs(m.pence)), m.pence < 0 ? 380 : 470, y);
        }
        y += 22;
        put(doc, "Balance at end of page", 40, y);
        put(doc, formatPence(closing), 470, y);
      }
    });
    opening = closing;
  }
  const expected: StatementReadingOutput = {
    bankName,
    accountNumber,
    periodStart,
    periodEnd,
    openingBalance: formatPence(firstOpening),
    closingBalance: pages.at(-1)!.closingBalance,
    pages,
    warnings: [],
  };
  return { bytes: await makePdf([595, 842], draws), expected, labels };
}

// ---------- invoices ----------

const ITEMS = [
  "Invented widget, blue",
  "Pretend consulting hour",
  "Sample cardboard box",
  "Imaginary cable, 2 m",
  "Test toner cartridge",
  "Fictional desk lamp",
  "Made-up delivery charge",
  "Placeholder licence seat",
];

async function invoice(
  rng: Rng,
  layout: InvoiceFixture["layout"],
): Promise<{ bytes: Buffer; expected: InvoiceReading; pages: number }> {
  const receipt = layout === "receipt";
  const withGst = layout !== "simple";
  const count = { simple: 2, gst: 5, long: 26, receipt: 4 }[layout];
  const supplier = {
    simple: "Quillnook Paper Mill (TEST) Ltd",
    gst: "Gridwatt Imaginary Supplies (TEST) Ltd",
    long: "Oddments Wholesale Pretend (TEST) Ltd",
    receipt: "Cafe Inventado TEST",
  }[layout];
  const gstNumber = withGst ? `GST-TEST-${rng.int(100000, 999999)}` : null;
  const number = receipt
    ? `R-${rng.int(10000, 99999)}`
    : `INV-T-${rng.int(1000, 9999)}`;
  const invoiceDate = numeric(rng.int(1, 14), 8);
  const dueDate = receipt ? null : numeric(rng.int(15, 28), 9);
  const lines = Array.from({ length: count }, (_, i) => {
    const quantity = rng.int(1, 5);
    const net = quantity * rng.int(150, receipt ? 900 : 25000);
    const gst = withGst ? Math.round(net * 0.05) : 0;
    return {
      description: receipt
        ? ["Flat white", "Pastry", "Water", "Sandwich"][i]
        : `${ITEMS[i % ITEMS.length]} #${i + 1}`,
      quantity,
      net,
      gst,
    };
  });
  const subtotal = lines.reduce((s, l) => s + l.net, 0);
  const tax = lines.reduce((s, l) => s + l.gst, 0);
  const total = subtotal + tax;
  const expected: InvoiceReading = {
    fields: {
      supplier,
      invoiceNumber: number,
      invoiceDate,
      dueDate,
      subtotal: formatPence(subtotal),
      taxAmount: withGst ? formatPence(tax) : null,
      total: formatPence(total),
      currencyReference: "GBP",
    },
    supplierGstNumber: gstNumber,
    lines: lines.map((l) => ({
      description: l.description,
      quantity: l.quantity,
      net: formatPence(l.net),
      // A till receipt prints GST only as a total.
      gst: withGst && !receipt ? formatPence(l.gst) : null,
    })),
    textLayer: true,
    warnings: [],
  };
  const perPage = receipt ? count : 18;
  const pageCount = Math.ceil(count / perPage);
  const draws: ((doc: PDFKit.PDFDocument) => void)[] = [];
  for (let p = 0; p < pageCount; p++) {
    const slice = lines.slice(p * perPage, (p + 1) * perPage);
    const last = p === pageCount - 1;
    draws.push((doc) => {
      if (receipt) {
        let y = 20;
        put(doc, supplier, 12, y);
        put(doc, `GST no ${gstNumber}`, 12, (y += 12));
        put(doc, `Receipt ${number}`, 12, (y += 12));
        put(doc, `Date ${invoiceDate}`, 12, (y += 12));
        y += 6;
        for (const l of slice) {
          put(doc, `${l.quantity} x ${l.description}`, 12, (y += 12));
          put(doc, formatPence(l.net), 150, y);
        }
        y += 6;
        put(doc, "Subtotal", 12, (y += 12));
        put(doc, formatPence(subtotal), 150, y);
        put(doc, "GST 5%", 12, (y += 12));
        put(doc, formatPence(tax), 150, y);
        put(doc, "Total GBP", 12, (y += 12));
        put(doc, formatPence(total), 150, y);
        return;
      }
      put(doc, supplier, 40, 40);
      put(doc, "1 Imaginary Quay, Testville, FX1 0AA", 40, 54);
      if (gstNumber) put(doc, `GST registration ${gstNumber}`, 40, 68);
      put(doc, `Invoice ${number}`, 400, 40);
      put(doc, `Invoice date ${invoiceDate}`, 400, 54);
      put(doc, `Due date ${dueDate}`, 400, 68);
      put(doc, `Page ${p + 1} of ${pageCount}`, 400, 82);
      put(doc, "Bill to: Invented Customer (TEST)", 40, 100);
      let y = 130;
      put(doc, "Description", 40, y);
      put(doc, "Qty", 300, y);
      put(doc, "Net", 370, y);
      if (withGst) put(doc, "GST", 460, y);
      for (const l of slice) {
        y += 14;
        put(doc, l.description, 40, y);
        put(doc, String(l.quantity), 300, y);
        put(doc, formatPence(l.net), 370, y);
        if (withGst) put(doc, formatPence(l.gst), 460, y);
      }
      if (!last) {
        put(doc, "Continued on next page", 40, y + 24);
        return;
      }
      y += 26;
      put(doc, "Subtotal", 300, y);
      put(doc, formatPence(subtotal), 460, y);
      if (withGst) {
        put(doc, "GST 5%", 300, (y += 14));
        put(doc, formatPence(tax), 460, y);
      }
      put(doc, "Total GBP", 300, (y += 14));
      put(doc, formatPence(total), 460, y);
    });
  }
  const size: [number, number] = receipt ? [210, 300] : [595, 842];
  return { bytes: await makePdf(size, draws), expected, pages: pageCount };
}

// ---------- corpus ----------

export async function generateFixtures(
  options: GenerateOptions = {},
): Promise<GeneratedCorpus> {
  const outDir = options.outDir ?? defaultFixturesDir();
  const seed = options.seed ?? FIXTURE_SEED;
  const rng = prng(seed);
  await mkdir(outDir, { recursive: true });
  const entries: FixtureEntry[] = [];
  const hashes: Record<string, string> = {};
  const write = async (name: string, bytes: Uint8Array | string) => {
    await writeFile(join(outDir, name), bytes);
    hashes[name] = createHash("sha256").update(bytes).digest("hex");
  };
  const add = async (entry: FixtureEntry, bytes: Uint8Array) => {
    await write(entry.file, bytes);
    await write(entry.id + ".truth.json", JSON.stringify(entry, null, 2) + "\n");
    entries.push(entry);
  };
  const pdfs = new Map<string, Buffer>();
  const plan: [StatementLayout, number][] = [
    ["A", 3],
    ["B", 1],
    ["C", 1],
    ["D", 2],
  ];
  for (const [layout, pages] of plan) {
    const made = await statement(rng, layout, pages, 8);
    const id = `statement-${layout}`;
    pdfs.set(id, made.bytes);
    await add(
      {
        id,
        kind: "statement_read",
        docType: id,
        layout,
        parserLayout: layout === "A",
        variant: "pdf",
        mimeType: "application/pdf",
        file: id + ".pdf",
        pages,
        expectedWarnings: [],
        expected: made.expected,
        labels: made.labels,
      },
      made.bytes,
    );
  }
  for (const layout of ["simple", "gst", "long", "receipt"] as const) {
    const made = await invoice(rng, layout);
    const id = `invoice-${layout}`;
    pdfs.set(id, made.bytes);
    await add(
      {
        id,
        kind: "invoice_read",
        docType: id,
        layout,
        variant: "pdf",
        mimeType: "application/pdf",
        file: id + ".pdf",
        pages: made.pages,
        expectedWarnings: made.expected.lines.length > 20 ? ["too_many_lines"] : [],
        expected: made.expected,
      },
      made.bytes,
    );
  }
  if (options.images !== false) {
    for (const source of ["statement-B", "invoice-simple", "invoice-receipt"]) {
      const base = entries.find((e) => e.id === source)!;
      const png = await renderFirstPage(pdfs.get(source)!);
      for (const variant of ["jpeg-clean", "jpeg-degraded"] as const) {
        const id = `${source}.${variant}`;
        const jpeg = await degradeToJpeg(png, variant === "jpeg-degraded");
        const expected =
          base.kind === "invoice_read"
            ? { ...base.expected, textLayer: false }
            : base.expected;
        await add(
          {
            ...base,
            ...(base.kind === "statement_read" ? { parserLayout: false } : {}),
            id,
            variant,
            mimeType: "image/jpeg",
            file: id + ".jpg",
            expected,
          } as FixtureEntry,
          jpeg,
        );
      }
    }
  }
  await writeFile(
    join(outDir, "corpus.json"),
    JSON.stringify({ seed, entries: entries.map((e) => e.id) }, null, 2) + "\n",
  );
  return { outDir, seed, entries, hashes };
}

/** Reads a corpus written by generateFixtures. */
export async function loadFixtures(outDir = defaultFixturesDir()) {
  const index = JSON.parse(await readFile(join(outDir, "corpus.json"), "utf8")) as {
    seed: number;
    entries: string[];
  };
  const entries: FixtureEntry[] = [];
  for (const id of index.entries)
    entries.push(JSON.parse(await readFile(join(outDir, id + ".truth.json"), "utf8")));
  return { outDir, seed: index.seed, entries };
}
