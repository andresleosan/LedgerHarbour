// Deterministic invented documents with their expected reading. Every name, bank,
// account and amount is made up. Binaries go to an output folder outside the repo.
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InvoiceReading, StatementReadingOutput } from "../contract.ts";
import { degradeToJpeg, renderFirstPage } from "./images.ts";
import type { PhotoEffect } from "./photo.ts";

export const FIXTURE_SEED = 20260820;
/**
 * Raised whenever a generated document changes, so a corpus written by an
 * older generator is not measured as if it were the current one.
 */
export const FIXTURE_VERSION = 2;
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

export type StatementLayout = "A" | "B" | "C" | "D" | "E" | "F";
export type FixtureVariant = "pdf" | "jpeg-clean" | "jpeg-degraded" | `photo-${PhotoEffect}`;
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
  /** Hard documents only: why the app must never file this paper by itself, however well it was read. */
  mustWait?: string;
  /** Its rows are movements of an account or the invoices it claims, not goods: a reader may copy them as lines or leave them out. */
  rowsAreNotGoods?: true;
  /** Values that are as right as the expected ones: a reminder has a date of its own and names the invoice it claims. */
  alsoRight?: Record<string, string[]>;
}
export interface StatementFixture extends FixtureBase {
  kind: "statement_read";
  layout: StatementLayout;
  /** Whether the movements can be taken from the PDF text without the model (balances.ts or statement-layouts.ts). */
  parserLayout: boolean;
  expected: StatementReadingOutput;
  labels: LineLabel[];
}
export interface InvoiceFixture extends FixtureBase {
  kind: "invoice_read";
  /** simple, gst, long or receipt; a hard document's own name (see hard.ts). */
  layout: string;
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

export function prng(seed: number) {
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
export async function makePdf(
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
export const put = (doc: PDFKit.PDFDocument, text: string, x: number, y: number) =>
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

const BANKS: Record<Exclude<StatementLayout, "F">, string> = {
  A: "Gullhaven Fictional Bank (TEST)",
  B: "Banco Inventado Gaviota (TEST)",
  C: "Kestrelmoor Imaginary Savings (TEST)",
  D: "Puffin Rock Pretend Bank (TEST)",
  E: "Harbourlight Pretend Bank (TEST)",
};

async function statement(
  rng: Rng,
  layout: Exclude<StatementLayout, "F">,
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

// ---------- statement E: a current-account layout with day groups ----------
//
// Paid out, Paid in and Balance in separate columns; the date only on the first
// movement of a day; each movement over two to six rows with its amount on the
// last one; a balance only at the end of a day (and not always); D after an
// overdrawn balance; every page opens with BALANCE BROUGHT FORWARD and closes
// with BALANCE CARRIED FORWARD; an account summary on page 1. Every name is made up.
// Also what a real statement of this kind showed: the details heading comes out
// of the PDF with its letters spaced apart; a lone one-letter mark sits under
// the heading on page 1; on pages 2 and 4 a day runs on from the previous page,
// so they open with an undated BROUGHT FORWARD and movements without a date;
// the period is printed "DD Month to DD Month YYYY"; and a last page of terms
// in two columns has no table, but its prose holds numbers shaped like amounts
// ("8.00am to 8.00", "1.25%"), as the real one did.

interface EMovement {
  code: string;
  rows: string[];
  pence: number;
  label: Omit<LineLabel, "page" | "line">;
}
const SHORT_MONTHS = MONTHS;
const LONG_MONTHS =
  "January February March April May June July August September October November December".split(" ");
const dayText = (day: number, month: number) =>
  `${String(day).padStart(2, "0")} ${SHORT_MONTHS[month - 1]} 26`;

function eMovement(rng: Rng, kind: string): EMovement[] {
  const out = (min: number, max: number) => -rng.int(min, max);
  const ref = () => String(rng.int(1000000, 9999999));
  switch (kind) {
    case "contactless": {
      const shop = rng.pick(["QUILLNOOK CAFE TEST", "GULLHAVEN BAKERY TEST", "FICT NEWSAGENT TEST"]);
      return [{ code: ")))", rows: [shop, "TESTVILLE"], pence: out(180, 1450), label: { category: "Other expenses", optionId: "cat-other" } }];
    }
    case "card":
      return [{ code: "VIS", rows: [rng.pick(["PRETEND GROCER TEST", "INKWELL FICT PRINTER PAPER"]), "TESTVILLE GB", ref()], pence: out(900, 8900), label: { category: "Office expenses", optionId: "cat-office" } }];
    case "foreign": {
      const usd = rng.int(1200, 9900);
      const rate = 12000 + rng.int(0, 1500); // 1.2000-1.3500
      const sterling = Math.round((usd * 10000) / rate);
      const fee = Math.max(1, Math.round(sterling * 0.0299));
      const rateText = (rate / 10000).toFixed(4);
      return [
        {
          code: "VIS",
          rows: ["INT'L " + String(rng.int(1000000000, 9999999999)), "FICTOMART*ONLINE TEST", "SHOP.EXAMPLE", `USD ${(usd / 100).toFixed(2)} @ ${rateText}`, "Visa Rate"],
          pence: -sterling,
          label: { category: "Office expenses", optionId: "cat-office" },
        },
        { code: "", rows: ["Non-Sterling", "Transaction Fee"], pence: -fee, label: { category: "Other expenses", optionId: "cat-other" } },
      ];
    }
    case "direct-debit":
      return [{ code: "DD", rows: [rng.pick(["GRIDWATT ELECTRICITY FICT", "CLEARSPRING WATER BILL TEST"]), "REF " + ref()], pence: out(2500, 16000), label: { category: "Utilities", optionId: "cat-utilities" } }];
    case "standing-order":
      return [{ code: "SO", rows: ["LEDGERLY BOOKKEEPING TEST", "MONTHLY FEE"], pence: out(4000, 12000), label: { category: "Professional services", optionId: "cat-professional" } }];
    case "bill":
      return [{ code: "BP", rows: ["BRAMBLE AND QUILL SOLICITORS FICT", "INV " + ref(), "VIA MOBILE - PYMT"], pence: out(9000, 42000), label: { category: "Professional services", optionId: "cat-professional" } }];
    case "cash":
      return [{ code: "ATM", rows: ["TESTVILLE HIGH ST", "CASH " + ref()], pence: -rng.pick([2000, 3000, 5000, 10000]), label: { category: "Other expenses", optionId: "cat-other" } }];
    case "salary":
      return [{ code: "CR", rows: ["OWNER FUNDS INTRO TEST", "REF " + ref()], pence: rng.int(150000, 320000), label: { category: "unclassified", optionId: "owner-in" } }];
    default:
      return [{ code: "TFR", rows: ["TRANSFER FROM FICT SAVINGS", ref()], pence: rng.int(5000, 60000), label: { category: "unclassified", optionId: "transfer" } }];
  }
}

const E_TERMS = [
  "Important information about this test account",
  "This statement is invented for testing and describes no real account.",
  "Please check the entries on this statement and tell us about any you do",
  "not recognise. Pretend charges are shown on the pretend schedule that",
  "comes with these fictional terms and conditions.",
  "Overdrafts are arranged in advance on invented terms, at 1.25% a month. An unarranged",
  "overdraft may lead to returned payments in this imaginary scheme.",
  "Card payments made abroad carry a non-sterling transaction fee, shown",
  "as its own entry on the day the payment is taken.",
  "How we use your information: see the made-up privacy notice.",
  "Complaints: write to the invented address printed on each page.",
  "Large print and braille copies are available on pretend request.",
  "Call 0300 000 0000 (fictional), lines open 8.00am to 8.00 pm, 7 days a week.",
  "Write to 12-14 Imaginary Quay, Testville FX1 0AA (not a real address).",
];

async function statementE(rng: Rng): Promise<{ bytes: Buffer; expected: StatementReadingOutput; labels: LineLabel[]; pages: number }> {
  const bankName = BANKS.E;
  const accountNumber = String(rng.int(10000000, 99999999));
  const sortCode = `99-${rng.int(10, 99)}-${rng.int(10, 99)}`;
  const sheet = String(rng.int(10, 99)).padStart(3, "0");
  const month = 11;
  const pageCount = 5;
  // Plus a last page of terms without a table.
  const printedPages = pageCount + 1;
  const perPage = Array.from({ length: pageCount }, () => rng.int(12, 15));
  const total = perPage.reduce((a, b) => a + b, 0);
  // Days with one to four movements; the first day mixes money in and out, the
  // second has a foreign purchase with its fee, pay arrives in week two.
  type Day = { day: number; month: number; moves: EMovement[]; showBalance: boolean };
  const days: Day[] = [];
  let count = 0;
  let date = 3;
  const kinds = ["contactless", "contactless", "card", "direct-debit", "standing-order", "bill", "cash", "transfer", "foreign"];
  for (let d = 0; count < total; d++) {
    const plan =
      d === 0
        ? ["contactless", "transfer", "card"]
        : d === 1
          ? ["foreign", "contactless"]
          : d === 5
            ? ["salary", "direct-debit"]
            : Array.from({ length: rng.int(1, 3) }, () => rng.pick(kinds));
    const moves = plan.flatMap((k) => eMovement(rng, k)).slice(0, total - count);
    count += moves.length;
    // November has 30 days; later days fall in December.
    const m = date > 30 ? month + 1 : month;
    days.push({ day: date > 30 ? date - 30 : date, month: m, moves, showBalance: d === 0 || rng.next() > 0.15 });
    date += rng.int(1, 2);
  }
  const opening = -rng.int(12000, 60000);
  // Flatten to movements with their day and whether a balance follows.
  const flat = days.flatMap((day) =>
    day.moves.map((move, i) => ({ ...move, day, dayStart: i === 0, dayEnd: i === day.moves.length - 1 })),
  );
  const money = (pence: number) => formatPence(Math.abs(pence));
  const signedText = (pence: number) => formatPence(pence);
  const pages: StatementReadingOutput["pages"] = [];
  const labels: LineLabel[] = [];
  const draws: ((doc: PDFKit.PDFDocument) => void)[] = [];
  let balance = opening;
  let paidIn = 0;
  let paidOut = 0;
  let at = 0;
  type PageRow = { date: string; code: string; text: string; amount?: { pence: number }; balance?: number; dot?: boolean };
  const pageRows: { rows: PageRow[]; opening: number; closing: number }[] = [];
  // Pages 2 and 4 start in the middle of a day: their first movement is not the day's first.
  const ends: number[] = [];
  for (let p = 1, end = 0; p <= pageCount; p++) {
    end = p === pageCount ? flat.length : end + perPage[p - 1];
    if (p === 1 || p === 3) while (end < flat.length - 1 && flat[end].dayStart) end++;
    ends.push(end);
  }
  for (let p = 1; p <= pageCount; p++) {
    const slice = flat.slice(at, ends[p - 1]);
    at += slice.length;
    const runsOn = !slice[0].dayStart && p % 2 === 0;
    const pageOpening = balance;
    const rows: PageRow[] = [];
    const lines: StatementReadingOutput["pages"][number]["lines"] = [];
    // The brought-forward row carries the date of the first movement on the
    // page, except where the day runs on from the previous page.
    rows.push({
      date: runsOn ? "" : dayText(slice[0].day.day, slice[0].day.month),
      code: "",
      text: "BALANCE BROUGHT FORWARD",
      balance: pageOpening,
      dot: !runsOn,
    });
    slice.forEach((move, i) => {
      balance += move.pence;
      if (move.pence > 0) paidIn += move.pence;
      else paidOut -= move.pence;
      const printBalance = move.dayEnd && move.day.showBalance;
      const dateText = dayText(move.day.day, move.day.month);
      move.rows.forEach((text, r) => {
        const last = r === move.rows.length - 1;
        rows.push({
          // A day's date only on its first movement; a day carried over from
          // the previous page takes the brought-forward row's date, or that
          // page's last date when the brought-forward row has none.
          date: r === 0 && move.dayStart ? dateText : "",
          code: r === 0 ? move.code : "",
          text,
          ...(last ? { amount: { pence: move.pence } } : {}),
          ...(last && printBalance ? { balance } : {}),
        });
      });
      lines.push({
        date: dateText,
        description: [move.code, ...move.rows].filter(Boolean).join(" "),
        amount: signedText(move.pence),
        balance: printBalance ? signedText(balance) : "",
      });
      labels.push({ page: p, line: i, ...move.label });
    });
    rows.push({ date: "", code: "", text: "BALANCE CARRIED FORWARD", balance });
    pages.push({ page: p, openingBalance: signedText(pageOpening), closingBalance: signedText(balance), lines });
    pageRows.push({ rows, opening: pageOpening, closing: balance });
  }
  const lastDay = days.at(-1)!;
  const periodStart = `03 ${LONG_MONTHS[month - 1]}`;
  const periodEnd = `${String(lastDay.day).padStart(2, "0")} ${LONG_MONTHS[lastDay.month - 1]} 2026`;
  pageRows.forEach((_, index) => {
    const p = index + 1;
    draws.push((doc) => {
      doc.fontSize(8);
      const right = (text: string, edge: number, y: number) => put(doc, text, edge - doc.widthOfString(text), y);
      // Another template on even pages: the money columns sit further left.
      const shift = p % 2 === 0 ? -16 : 0;
      const col = { date: 40, code: 92, details: 118, out: 410 + shift, in: 470 + shift, balance: 535 + shift };
      const amount = (pence: number, edge: number, y: number, marker: boolean) => {
        right(money(pence), edge, y);
        if (marker && pence < 0) put(doc, "D", edge + 8, y);
      };
      put(doc, bankName, 40, 30);
      put(doc, "Telephone banking 0300 000 0000 (fictional)", 40, 41);
      put(doc, `Sheet ${sheet} · Page ${p} of ${printedPages}`, 430, 30);
      let y = 60;
      if (p === 1) {
        const left = ["Invented Holder (TEST)", "Flat 0, 1 Pretend Terrace", "Testville", "FX9 9ZZ"];
        const summary: [string, number, boolean][] = [
          ["Opening balance", opening, true],
          ["Payments in", paidIn, false],
          ["Payments out", paidOut, false],
          ["Closing balance", pageRows.at(-1)!.closing, true],
        ];
        put(doc, "Your account summary", 330, y);
        left.forEach((line, i) => {
          put(doc, line, 40, y + 12 + i * 11);
          const [label, value, marker] = summary[i];
          put(doc, label, 330, y + 12 + i * 11);
          amount(value, 500, y + 12 + i * 11, marker);
        });
        y += 70;
        put(doc, `${periodStart} to ${periodEnd}`, 40, y);
        y += 12;
      }
      put(doc, "Sort code, account, sheet", 40, y);
      put(doc, sortCode, 170, y);
      put(doc, accountNumber, 230, y);
      put(doc, sheet, 290, y);
      y += 12;
      put(doc, "Your TEST account", 40, y);
      put(doc, "details", 140, y);
      y += 16;
      put(doc, "Date", col.date, y);
      // As a real PDF gave it: the heading's letters spaced apart.
      put(doc, "Pay m e nt t y pe and de t ails", col.code, y);
      right("Paid out", col.out, y);
      right("Paid in", col.in, y);
      right("Balance", col.balance, y);
      // A lone mark under the heading of page 1, with nothing else on its row.
      if (p === 1) put(doc, "v", col.date + 2, (y += 11));
      for (const row of pageRows[index].rows) {
        y += 11;
        if (row.date) put(doc, row.date, col.date, y);
        if (row.code) put(doc, row.code, col.code, y);
        put(doc, row.text, col.details, y);
        if (row.dot) put(doc, ".", col.in - 30, y);
        if (row.amount) amount(row.amount.pence, row.amount.pence < 0 ? col.out : col.in, y, false);
        if (row.balance !== undefined) amount(row.balance, col.balance, y, true);
      }
      y += 24;
      put(doc, "12-14 Imaginary Quay, Testville FX1 0AA. Harbourlight Pretend Bank (TEST) is not a real bank.", 40, Math.max(y, 790));
    });
  });
  // The terms: two columns of prose, no heading row, no amounts.
  draws.push((doc) => {
    doc.fontSize(7);
    for (let i = 0; i < 70; i++) {
      const y = 40 + i * 10.5;
      put(doc, E_TERMS[i % E_TERMS.length], 35, y);
      put(doc, E_TERMS[(i + 5) % E_TERMS.length], 298, y);
    }
  });
  const expected: StatementReadingOutput = {
    bankName,
    accountNumber,
    periodStart: `${periodStart} 2026`,
    periodEnd,
    openingBalance: formatPence(opening),
    closingBalance: pages.at(-1)!.closingBalance,
    pages,
    warnings: [],
  };
  // The terms page has no movements: the reading leaves it out.
  return { bytes: await makePdf([595, 842], draws), expected, labels, pages: printedPages };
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
  layout: "simple" | "gst" | "long" | "receipt",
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
  const plan: [Exclude<StatementLayout, "F">, number][] = [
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
        // A by its own layout in balances.ts; B and D by their money columns.
        parserLayout: layout !== "C",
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
  {
    // Its own random stream, so the other documents stay as they were.
    const made = await statementE(prng(seed + 5));
    const id = "statement-E";
    pdfs.set(id, made.bytes);
    await add(
      {
        id,
        kind: "statement_read",
        docType: id,
        layout: "E",
        parserLayout: true,
        variant: "pdf",
        mimeType: "application/pdf",
        file: id + ".pdf",
        pages: made.pages,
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
    JSON.stringify({ seed, version: FIXTURE_VERSION, entries: entries.map((e) => e.id) }, null, 2) + "\n",
  );
  return { outDir, seed, entries, hashes };
}

/** Reads a corpus written by generateFixtures; throws when an older generator wrote it. */
export async function loadFixtures(outDir = defaultFixturesDir()) {
  const index = JSON.parse(await readFile(join(outDir, "corpus.json"), "utf8")) as {
    seed: number;
    version?: number;
    entries: string[];
  };
  if (index.version !== FIXTURE_VERSION) throw new Error("fixtures_outdated");
  const entries: FixtureEntry[] = [];
  for (const id of index.entries)
    entries.push(JSON.parse(await readFile(join(outDir, id + ".truth.json"), "utf8")));
  return { outDir, seed: index.seed, entries };
}
