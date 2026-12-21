import { expect, it } from "vitest";
import PDFDocument from "pdfkit";
import type { StatementReadingOutput } from "../src/contract.ts";
import { loadPdf } from "../src/documents/pdf.ts";
import { readDocument } from "../src/pipelines/read.ts";
import {
  findPeriod,
  readLayoutPage,
  readMoney,
  readStatementLayout,
} from "../src/pipelines/statement-layouts.ts";
import { LlmError, type LlmClient, type LlmRequest, type TextRow } from "../src/types.ts";

// A row is [x, text] cells; a character is 4 units wide. Invented values only.
type Cells = [number, string][];
const row = (y: number, cells: Cells): TextRow => ({
  y,
  cells: cells.map(([x, text]) => ({ x, right: x + text.length * 4, text })),
});
const page = (rows: Cells[]) => rows.map((cells, i) => row(800 - i * 11, cells));
// Money columns right-aligned at 400 (out), 460 (in) and 530 (balance).
const R = (text: string, edge: number): [number, string] => [edge - text.length * 4, text];
const HEADER: Cells = [[40, "Date"], [92, "Payment type and details"], R("Paid out", 400), R("Paid in", 460), R("Balance", 530)];

const sample = (): Cells[] => [
  [[40, "Test Pretend Bank"]],
  HEADER,
  [[40, "02 Mar 26"], [118, "BALANCE BROUGHT FORWARD"], [420, "."], R("100.00", 530), [536, "D"]],
  [[40, "02 Mar 26"], [92, ")))"], [118, "FICT CAFE TEST"]],
  [[118, "TESTVILLE"], R("4.50", 400)],
  [[92, "CR"], [118, "INVENTED CLIENT TEST"], R("250.00", 460)],
  [[92, "VIS"], [118, "INT'L 0001112223"]],
  [[118, "FICTOMART*ONLINE TEST"]],
  [[118, "USD 12.00 @ 1.2000"]],
  [[118, "Visa Rate"], R("10.00", 400), R("135.50", 530)],
  [[40, "03 Mar 26"], [92, "DD"], [118, "GRIDWATT FICT"]],
  [[118, "REF 77"], R("200.00", 400), R("64.50 D", 530)],
  [[118, "BALANCE CARRIED FORWARD"], R("64.50", 530), [536, "D"]],
  [[40, "1-3 Imaginary Quay, Testville"]],
];

it("groups rows into movements, inherits the day's date and signs by column", () => {
  const read = readLayoutPage(page(sample()))!;
  expect(read.openingBalance).toBe("-100.00");
  expect(read.closingBalance).toBe("-64.50");
  expect(read.lines).toEqual([
    { date: "02 Mar 26", description: "))) FICT CAFE TEST TESTVILLE", amount: "-4.50", balance: "" },
    { date: "02 Mar 26", description: "CR INVENTED CLIENT TEST", amount: "250.00", balance: "" },
    {
      date: "02 Mar 26",
      description: "VIS INT'L 0001112223 FICTOMART*ONLINE TEST USD 12.00 @ 1.2000 Visa Rate",
      amount: "-10.00",
      balance: "135.50",
    },
    { date: "03 Mar 26", description: "DD GRIDWATT FICT REF 77", amount: "-200.00", balance: "-64.50" },
  ]);
});

it("reads D, OD and DR as overdrawn and CR as in credit, as a suffix or a cell of their own", () => {
  expect(readMoney("1,234.56 D")).toMatchObject({ digits: "1,234.56", negative: true, pence: -123456n });
  expect(readMoney("12.00OD")?.negative).toBe(true);
  expect(readMoney("12.00", "DR")?.negative).toBe(true);
  expect(readMoney("12.00 CR")?.negative).toBe(false);
  expect(readMoney("-12.00")?.negative).toBe(true);
  expect(readMoney("(12.00)")?.negative).toBe(true);
  expect(readMoney("12.0")).toBeNull();
  expect(readMoney("USD 12.00 @ 1.2000")).toBeNull();
  const rows = sample();
  rows[11] = [[118, "REF 77"], R("200.00", 400), R("64.50", 530), [536, "OD"]];
  expect(readLayoutPage(page(rows))!.lines[3].balance).toBe("-64.50");
});

it("accepts other names for the columns", () => {
  for (const [out, inn, balance] of [
    ["Money out", "Money in", "Balance"],
    ["Debit", "Credit", "Running balance"],
    ["Withdrawn", "Paid in", "Balance (£)"],
    ["Payments out", "Payments in", "Balance"],
  ]) {
    const rows = sample();
    rows[1] = [[40, "Date"], [92, "Description"], R(out, 400), R(inn, 460), R(balance, 530)];
    const read = readLayoutPage(page(rows));
    expect(read?.lines.map((l) => l.amount)).toEqual(["-4.50", "250.00", "-10.00", "-200.00"]);
  }
});

it("finds the columns again on each page when they move", () => {
  const shift = (cells: Cells[], dx: number): Cells[] =>
    cells.map((cells) => cells.map(([x, t]) => [x >= 300 ? x + dx : x, t] as [number, string]));
  const layout = readStatementLayout([
    { page: 1, rows: page(sample()) },
    { page: 2, rows: page(shift(sample(), -25)) },
    { page: 3, rows: page(shift(sample(), 30)) },
  ])!;
  for (const read of layout.pages) expect(read!.lines.map((l) => l.amount)).toEqual(["-4.50", "250.00", "-10.00", "-200.00"]);
});

it("gives a page up when it does not understand it, so the model reads it", () => {
  const unknownHeader = sample();
  unknownHeader[1] = [[40, "Date"], [92, "Details"], R("Amount", 460), R("Balance", 530)];
  const textInMoney = sample();
  textInMoney[4] = [[118, "TESTVILLE"], R("4.50", 400), [440, "see note"]];
  const orphan = sample();
  orphan[11] = [[118, "REF 77"]]; // the day ends without an amount
  const twoAmounts = sample();
  twoAmounts[4] = [[118, "TESTVILLE"], R("4.50", 400), R("5.00", 460)];
  for (const rows of [unknownHeader, textInMoney, orphan, twoAmounts]) expect(readLayoutPage(page(rows))).toBeNull();
  expect(readStatementLayout([{ page: 1, rows: page(unknownHeader) }, { page: 2, rows: null }])).toBeNull();
});

it("reads the period, the account number and the account summary", () => {
  const top: Cells[] = [
    [[40, "Invented Holder (TEST)"], [330, "Opening balance"], R("100.00", 500), [506, "D"]],
    [[40, "Testville"], [330, "Payments in"], R("250.00", 500)],
    [[330, "Payments out"], R("214.50", 500)],
    [[330, "Closing balance"], R("64.50", 500), [506, "D"]],
    [[40, "15 December to 14 January 2027"]],
    [[40, "Sort code, account, sheet"], [170, "99-01-02"], [230, "12345678"], [290, "007"]],
  ];
  const layout = readStatementLayout([{ page: 1, rows: page([...top, ...sample()]) }])!;
  expect([layout.periodStart, layout.periodEnd]).toEqual(["15 December 2026", "14 January 2027"]);
  expect(layout.accountNumber).toBe("12345678");
  expect(layout.summary).toEqual({ page: 1, opening: "-100.00", closing: "-64.50", paidIn: "250.00", paidOut: "214.50" });
  // The model is only shown the page without its movements.
  expect(layout.headerText).toContain("Invented Holder (TEST)");
  expect(layout.headerText).not.toContain("FICT CAFE TEST");
  expect(findPeriod(page([[[40, "Statement period 01/03/2026 to 31/03/2026"]]]))).toEqual({ start: "01/03/2026", end: "31/03/2026" });
  // Labels it does not know: four amounts in a row are taken in order only when they add up.
  const unlabelled = (closing: string): Cells[] => [
    [[330, "Start"], R("100.00", 500), [506, "D"]],
    [[330, "Plus"], R("250.00", 500)],
    [[330, "Minus"], R("214.50", 500)],
    [[330, "End"], R(closing, 500), [506, "D"]],
  ];
  expect(readStatementLayout([{ page: 1, rows: page([...unlabelled("64.50"), ...sample()]) }])!.summary).toEqual({
    page: 1,
    opening: "-100.00",
    closing: "-64.50",
    paidIn: "250.00",
    paidOut: "214.50",
  });
  expect(readStatementLayout([{ page: 1, rows: page([...unlabelled("64.00"), ...sample()]) }])!.summary).toBeNull();
});

// ---------------------------------------------------------------- through readDocument

async function cellPdf(pages: Cells[][]) {
  const doc = new PDFDocument({ autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  for (const rows of pages) {
    doc.addPage();
    doc.font("Helvetica").fontSize(8);
    rows.forEach((cells, i) => {
      for (const [x, text] of cells) {
        // Text ending at a right edge in the helper is placed by its real width here.
        const width = text.length * 4;
        const atRight = cells.length > 1 && x > 300 && !/^[A-Z]{1,2}$/.test(text);
        const left = atRight ? x + width - doc.widthOfString(text) : x;
        doc.text(text, left, 40 + i * 12, { lineBreak: false });
      }
    });
  }
  doc.end();
  await done;
  return { mimeType: "application/pdf" as const, bytes: new Uint8Array(Buffer.concat(chunks)) };
}
function headerOnly(reply: unknown = { bankName: "Test Pretend Bank", accountNumber: "", periodStart: "", periodEnd: "" }) {
  const calls: LlmRequest<unknown>[] = [];
  const llm: LlmClient = {
    supportsImages: true,
    async completeJson<T>(r: LlmRequest<T>) {
      calls.push(r as LlmRequest<unknown>);
      if (reply instanceof Error) throw reply;
      return r.parse.parse(reply);
    },
  };
  return { llm, calls };
}
const top: Cells[] = [
  [[40, "Test Pretend Bank"], [330, "Opening balance"], R("100.00", 500), [506, "D"]],
  [[40, "Invented Holder (TEST)"], [330, "Payments in"], R("250.00", 500)],
  [[330, "Payments out"], R("214.50", 500)],
  [[330, "Closing balance"], R("64.50", 500), [506, "D"]],
  [[40, "02 March to 31 March 2026"]],
];

it("reads a recognised PDF without the model per page and checks days, pages and the summary", async () => {
  const pdf = await cellPdf([[...top, ...sample().slice(1)]]);
  const [loaded] = await loadPdf(pdf.bytes);
  expect(readLayoutPage(loaded.rows!)).not.toBeNull();
  const { llm, calls } = headerOnly();
  const { output } = (await readDocument("statement_read", pdf, llm)) as { output: StatementReadingOutput };
  expect(calls).toHaveLength(1);
  expect(calls[0].user).not.toContain("FICT CAFE");
  expect(output).toMatchObject({
    bankName: "Test Pretend Bank",
    periodStart: "02 March 2026",
    periodEnd: "31 March 2026",
    openingBalance: "-100.00",
    closingBalance: "-64.50",
  });
  expect(output.pages[0].lines.map((l) => [l.amount, l.balance])).toEqual([
    ["-4.50", ""],
    ["250.00", ""],
    ["-10.00", "135.50"],
    ["-200.00", "-64.50"],
  ]);
  expect(output.warnings).toEqual([]);
});

it("a day or page that does not tie is flagged where it is, not rejected", async () => {
  const rows = sample().slice(1);
  rows[3] = [[118, "TESTVILLE"], R("4.05", 400)]; // printed balances say 4.50
  const pdf = await cellPdf([[...top, ...rows]]);
  const { llm } = headerOnly();
  const { output } = (await readDocument("statement_read", pdf, llm)) as { output: StatementReadingOutput };
  expect(output.pages[0].lines).toHaveLength(4);
  expect(output.warnings).toEqual([
    // The summary's money out no longer matches the movements.
    { page: 1, line: null, code: "balance_mismatch" },
    // The day's balance is where it stops tying.
    { page: 1, line: 2, code: "balance_mismatch" },
  ]);
});

it("a failed header question leaves the bank name empty and keeps the movements", async () => {
  const pdf = await cellPdf([[...top, ...sample().slice(1)]]);
  const { llm, calls } = headerOnly(new LlmError("cut_off"));
  const { output } = (await readDocument("statement_read", pdf, llm)) as { output: StatementReadingOutput };
  expect(calls).toHaveLength(1);
  expect(output.bankName).toBe("");
  expect(output.pages[0].lines).toHaveLength(4);
  expect(output.warnings).toEqual([]);
});

// ---------------------------------------------------------------- time budget for model pages

const unknownPage = [
  "NORTHWIND BANK   Account 12345678",
  "Statement 01/03/2026 to 31/03/2026",
  "Date   Details   Amount   Balance",
  "Brought forward   300.00",
  "01/03/2026   Train   -20.00   280.00",
  "Carried forward   280.00",
];
const wrongReply = {
  bankName: "NORTHWIND BANK",
  accountNumber: "12345678",
  periodStart: "01/03/2026",
  periodEnd: "31/03/2026",
  openingBalance: "300.00",
  closingBalance: "280.00",
  pages: [{ page: 1, openingBalance: "300.00", closingBalance: "280.00", lines: [{ date: "01/03/2026", description: "Train", amount: "-29.00", balance: "280.00" }] }],
};
async function textOnlyPdf(rows: string[]) {
  return cellPdf([rows.map((r) => [[50, r]] as Cells)]);
}

it("a rereading that runs out of the page's time is stopped and the first reading kept", async () => {
  const calls: LlmRequest<unknown>[] = [];
  const llm: LlmClient = {
    supportsImages: true,
    async completeJson<T>(r: LlmRequest<T>) {
      calls.push(r as LlmRequest<unknown>);
      if (calls.length === 1) return r.parse.parse(wrongReply);
      // The rereading never answers on its own.
      return new Promise<T>((_, reject) => r.signal!.addEventListener("abort", () => reject(r.signal!.reason)));
    },
  };
  const started = Date.now();
  const { output } = (await readDocument("statement_read", await textOnlyPdf(unknownPage), llm, { pageBudgetMs: 300 })) as {
    output: StatementReadingOutput;
  };
  expect(Date.now() - started).toBeLessThan(3000);
  expect(calls.map((c) => c.thinking)).toEqual(["off", "low"]);
  expect(output.pages[0].lines[0].amount).toBe("-29.00");
  expect(output.warnings.some((w) => w.code === "not_in_document")).toBe(true);
});

it("a rereading that cannot fit in the page's time is not started", async () => {
  const calls: LlmRequest<unknown>[] = [];
  const llm: LlmClient = {
    supportsImages: true,
    async completeJson<T>(r: LlmRequest<T>) {
      calls.push(r as LlmRequest<unknown>);
      await new Promise((resolve) => setTimeout(resolve, 60));
      return r.parse.parse(wrongReply);
    },
  };
  // 60 ms for the first reading leaves 40 ms: less than another reading needs.
  await readDocument("statement_read", await textOnlyPdf(unknownPage), llm, { pageBudgetMs: 100 });
  expect(calls).toHaveLength(1);
});

// ---------------------------------------------------------------- checks of photos that need no model

it("finds line dates that do not fit the period or their neighbours", async () => {
  const { incoherentDates } = await import("../src/pipelines/read.ts");
  expect(incoherentDates(["01/08/2026", "02/08/2026", "05/08/2026"], "01/08/2026", "31/08/2026")).toEqual([]);
  // A month misread on one line: outside the period and out of order.
  expect(incoherentDates(["01/08/2026", "02/09/2026", "05/08/2026"], "01/08/2026", "31/08/2026")).toEqual([1]);
  expect(incoherentDates(["01/08/2026", "12/08/2026", "05/08/2026", "06/08/2026"])).toEqual([1]);
  // Newest first is fine, and so are dates the reader cannot parse.
  expect(incoherentDates(["06/08/2026", "05/08/2026", "x", "01/08/2026"])).toEqual([]);
});

it("on a blurred photo flags what no sum checks even when both readings agree, and nothing on a sharp one", async () => {
  const { createCanvas } = await import("@napi-rs/canvas");
  const photo = (blur: boolean) => {
    const canvas = createCanvas(800, 1100);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 800, 1100);
    if (blur) ctx.filter = "blur(4px)";
    ctx.fillStyle = "#000";
    ctx.font = "28px sans-serif";
    for (let y = 60; y < 1080; y += 40) ctx.fillText("INVENTED 01/08/2026 TEST 123.45", 40, y);
    return { mimeType: "image/jpeg" as const, bytes: new Uint8Array(canvas.toBuffer("image/jpeg", 85)) };
  };
  const { sharpness } = await import("../src/documents/image.ts");
  const { BLURRED_BELOW } = await import("../src/pipelines/read.ts");
  expect(await sharpness(photo(false).bytes)).toBeGreaterThan(BLURRED_BELOW);
  expect(await sharpness(photo(true).bytes)).toBeLessThan(BLURRED_BELOW);
  const reply = {
    fields: {
      supplier: "INVENTED TEST LTD",
      invoiceNumber: "INV-1",
      invoiceDate: "01/08/2026",
      dueDate: "30/08/2026",
      subtotal: "100.00",
      taxAmount: "",
      total: "100.00",
      currencyReference: "GBP",
    },
    supplierGstNumber: "",
    lines: [{ description: "Widget", quantity: 1, net: "100.00", gst: "" }],
  };
  const read = async (blur: boolean) => {
    const llm: LlmClient = { supportsImages: true, completeJson: async (r) => r.parse.parse(reply) };
    const second = {
      readInvoice: async () => ({ invoiceDate: "01/08/2026", dueDate: "30/08/2026", total: "100.00" }),
      readStatementPage: async () => ({}),
    };
    const { output } = await readDocument("invoice_read", photo(blur), llm, { secondReader: second });
    return output.warnings;
  };
  expect(await read(false)).toEqual([]);
  // Everything no sum checks: names, numbers, dates, descriptions, quantities.
  expect(await read(true)).toEqual([
    { field: "supplier", code: "readers_disagree" },
    { field: "invoiceNumber", code: "readers_disagree" },
    { field: "invoiceDate", code: "readers_disagree" },
    { field: "dueDate", code: "readers_disagree" },
    { field: "currencyReference", code: "readers_disagree" },
    { field: "lines[0].description", code: "readers_disagree" },
    { field: "lines[0].quantity", code: "readers_disagree" },
  ]);
});

// ---------------------------------------------------------------- shapes seen on a real statement (invented values)

// A page that opens in the middle of the previous page's last day: an undated
// BROUGHT FORWARD and a movement without a date.
const runsOn = (opening = "64.50", amount = "10.00", closing = "74.50", date = ""): Cells[] => [
  HEADER,
  [[118, "BALANCE BROUGHT FORWARD"], R(opening, 530), [536, "D"]],
  [...(date ? [[40, date] as [number, string]] : []), [92, ")))"], [118, "FICT KIOSK TEST"]],
  [[118, "TESTVILLE"], R(amount, 400), R(closing + " D", 530)],
  [[118, "BALANCE CARRIED FORWARD"], R(closing, 530), [536, "D"]],
];
// Two columns of terms: no heading row and nothing shaped like an amount.
const terms = (extra = ""): Cells[] =>
  Array.from({ length: 30 }, (_, i) => [
    [35, `Invented term number ${i + 1} about this pretend account ${i === 3 ? extra : ""}`.trim()],
    [298, `Call 0300 000 000${i % 10} about invented term ${i + 1}, open 8am to 8pm`],
  ]);

it("drops a lone mark with no amount on its row, but not text that could be a movement", () => {
  const spaced = sample();
  spaced[1] = [[40, "Date"], [92, "Pay m e nt t y pe and de t ails"], R("Paid out", 400), R("Paid in", 460), R("Balance", 530)];
  for (const mark of ["v", "*", "• •"]) {
    const rows = [...spaced.slice(0, 2), [[42, mark]] as Cells, ...spaced.slice(2)];
    expect(readLayoutPage(page(rows))?.lines).toEqual(readLayoutPage(page(sample()))!.lines);
  }
  // Two letters or more before a new day may be a movement: the page goes to the model.
  for (const text of ["CR", "FICT"]) {
    const rows = [...sample().slice(0, 2), [[118, text]] as Cells, ...sample().slice(2)];
    expect(readLayoutPage(page(rows))).toBeNull();
  }
  // Text in a money column is never a stray mark.
  const inMoney = [...sample().slice(0, 2), [[440, "x"]] as Cells, ...sample().slice(2)];
  expect(readLayoutPage(page(inMoney))).toBeNull();
});

it("a day that runs on to the next page takes the previous page's last date, only when that page was read", () => {
  expect(readLayoutPage(page(runsOn()))).toBeNull();
  expect(readLayoutPage(page(runsOn()), "03 Mar 26")!.lines).toEqual([
    { date: "03 Mar 26", description: "))) FICT KIOSK TEST TESTVILLE", amount: "-10.00", balance: "-74.50" },
  ]);
  const layout = readStatementLayout([
    { page: 1, rows: page(sample()) },
    { page: 2, rows: page(runsOn()) },
  ])!;
  expect(layout.pages[1]!.lines[0].date).toBe("03 Mar 26");
  // The first page, or a page after one that was not understood, has no day to take.
  const unknown = sample();
  unknown[4] = [[118, "TESTVILLE"], R("4.50", 400), [440, "see note"]];
  expect(readStatementLayout([{ page: 1, rows: page(runsOn()) }, { page: 2, rows: page(sample()) }])!.pages[0]).toBeNull();
  expect(readStatementLayout([{ page: 1, rows: page(unknown) }, { page: 2, rows: page(runsOn()) }])).toBeNull();
});

it("leaves out a page of terms only when it has no amounts and the balances tie without it", () => {
  const first = page([...top, ...sample().slice(1)]); // summary closing 64.50 D
  const skip = (...rest: Cells[][]) =>
    readStatementLayout([{ page: 1, rows: first }, ...rest.map((rows, i) => ({ page: i + 2, rows: page(rows) }))])!.skip;
  expect(skip(terms())).toEqual([false, true]);
  // Something shaped like an amount: it may hold movements.
  expect(skip(terms("charge 12.50"))).toEqual([false, false]);
  // A rate is not an amount.
  expect(skip(terms("at 1.25% a year"))).toEqual([false, true]);
  // Between two tables, the pages on either side must run on.
  expect(skip(terms(), runsOn("64.50", "10.00", "74.50", "05 Mar 26"))).toEqual([false, true, false]);
  expect(skip(terms(), runsOn("70.00", "10.00", "80.00", "05 Mar 26"))).toEqual([false, false, false]);
  // At the end, the last table must close on the summary's closing balance.
  const offSummary = page([...top, ...sample().slice(1, -2), [[118, "BALANCE CARRIED FORWARD"], R("60.00", 530), [536, "D"]]]);
  expect(readStatementLayout([{ page: 1, rows: offSummary }, { page: 2, rows: page(terms()) }])!.skip).toEqual([false, false]);
});

it("a page it does not understand goes to the model alone; the others keep their reading and pages still run on", async () => {
  const head: Cells[] = [[[40, "Test Pretend Bank"]], [[40, "02 March to 31 March 2026"]]];
  const second: Cells[] = [
    HEADER,
    [[40, "04 Mar 26"], [118, "BALANCE BROUGHT FORWARD"], R("64.50", 530), [536, "D"]],
    [[40, "04 Mar 26"], [92, "SO"], [118, "LEDGERLY TEST"], R("10.00", 400), [440, "see note"]],
    [[118, "BALANCE CARRIED FORWARD"], R("74.50", 530), [536, "D"]],
  ];
  const third = (opening: string, closing: string): Cells[] => [
    HEADER,
    [[40, "05 Mar 26"], [118, "BALANCE BROUGHT FORWARD"], R(opening, 530), [536, "D"]],
    [[40, "05 Mar 26"], [92, "DD"], [118, "GRIDWATT FICT"], R("10.00", 400), R(closing + " D", 530)],
    [[118, "BALANCE CARRIED FORWARD"], R(closing, 530), [536, "D"]],
  ];
  const modelPage = {
    bankName: "",
    accountNumber: "",
    periodStart: "",
    periodEnd: "",
    openingBalance: "-64.50",
    closingBalance: "-74.50",
    pages: [{ page: 1, openingBalance: "-64.50", closingBalance: "-74.50", lines: [{ date: "04 Mar 26", description: "SO LEDGERLY TEST", amount: "-10.00", balance: "" }] }],
  };
  const run = async (pages: Cells[][]) => {
    const users: string[] = [];
    const llm: LlmClient = {
      supportsImages: true,
      async completeJson<T>(r: LlmRequest<T>) {
        users.push(r.user);
        return r.parse.parse(r.user.includes("Page 2\n") ? modelPage : { bankName: "Test Pretend Bank", accountNumber: "", periodStart: "", periodEnd: "" });
      },
    };
    const { output } = (await readDocument("statement_read", await cellPdf(pages), llm)) as { output: StatementReadingOutput };
    return { output, users };
  };
  // The summary lets the terms page be left out: the last table closes on its closing balance.
  const summary: Cells[] = [
    [[330, "Opening balance"], R("100.00", 500), [506, "D"]],
    [[330, "Payments in"], R("250.00", 500)],
    [[330, "Payments out"], R("234.50", 500)],
    [[330, "Closing balance"], R("84.50", 500), [506, "D"]],
  ];
  const { output, users } = await run([[...head, ...summary, ...sample().slice(1)], second, third("74.50", "84.50"), terms()]);
  // One header question and page 2; pages 1 and 3 from the layout, page 4 (terms) left out.
  expect(users).toHaveLength(2);
  expect(users.filter((u) => u.includes("Page 2\n"))).toHaveLength(1);
  expect(output.pages.map((p) => [p.page, p.lines.length])).toEqual([[1, 4], [2, 1], [3, 1]]);
  expect(output.pages[2].lines[0]).toEqual({ date: "05 Mar 26", description: "DD GRIDWATT FICT", amount: "-10.00", balance: "-84.50" });
  expect([output.openingBalance, output.closingBalance]).toEqual(["-100.00", "-84.50"]);
  expect(output.warnings).toEqual([]);
  // A break between pages is flagged on the page, not a rejection.
  const broken = await run([[...head, ...sample().slice(1)], second, third("80.00", "90.00")]);
  expect(broken.output.pages).toHaveLength(3);
  expect(broken.output.warnings).toEqual([{ page: 3, line: null, code: "balance_mismatch" }]);
});
