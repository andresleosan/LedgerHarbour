import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import PDFDocument from "pdfkit";
import type { StatementReadingOutput } from "../src/contract.ts";
import { loadPdf } from "../src/documents/pdf.ts";
import type { DocumentInterpreter } from "../src/egress/documents.ts";
import { generateFixtures } from "../src/fixtures/generate.ts";
import { balanceBreaks } from "../src/pipelines/balances.ts";
import { forTheApp, inheritDates, readDocument } from "../src/pipelines/read.ts";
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
    // As the app takes them: YYYY-MM-DD.
    periodStart: "2026-03-02",
    periodEnd: "2026-03-31",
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

// ---------------------------------------------------------------- pages the model reads twice

const unknownPage = [
  "NORTHWIND BANK   Account 12345678",
  "Statement 01/03/2026 to 31/03/2026",
  "Date   Details   Sum   Balance",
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
  // The amount is right; the balance is not on the page.
  pages: [{ page: 1, openingBalance: "300.00", closingBalance: "280.00", lines: [{ date: "01/03/2026", description: "Train", amount: "-20.00", balance: "290.00" }] }],
};
async function textOnlyPdf(rows: string[]) {
  return cellPdf([rows.map((r) => [[50, r]] as Cells)]);
}

/** A model that answers each reading of the page in turn; a failure is thrown. */
function inTurn(...answers: unknown[]) {
  const calls: LlmRequest<unknown>[] = [];
  const llm: LlmClient = {
    supportsImages: true,
    async completeJson<T>(r: LlmRequest<T>) {
      const answer = answers[calls.push(r as LlmRequest<unknown>) - 1];
      if (answer instanceof Error) throw answer;
      return r.parse.parse(answer);
    },
  };
  return { llm, calls };
}

it("a page that does not tie is always read once more, with a limit, and the reading with fewer findings is kept", async () => {
  const line = wrongReply.pages[0].lines[0];
  const page = (over: object) => ({ ...wrongReply, pages: [{ ...wrongReply.pages[0], lines: [{ ...line, ...over }] }] });
  // Amount and balance swapped, neither where it is printed, besides a date from nowhere.
  const worse = { ...page({ amount: "-21.00", balance: "290.00" }), openingBalance: "301.00" };
  for (const [again, balance] of [[page({ balance: "280.00" }), "280.00"], [worse, "290.00"], [new LlmError("cut_off"), "290.00"]] as const) {
    const { llm, calls } = inTurn(wrongReply, again);
    const { output } = (await readDocument("statement_read", await textOnlyPdf(unknownPage), llm)) as { output: StatementReadingOutput };
    expect(calls.map((c) => c.thinking)).toEqual(["off", "low"]);
    expect(calls[1].maxTokens).toBeLessThan(calls[0].maxTokens);
    expect(output.pages[0].lines[0]).toMatchObject({ amount: "-20.00", balance });
    expect(output.warnings.length > 0).toBe(balance === "290.00");
  }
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
  const read = async (blur: boolean, over = {}) => {
    const llm: LlmClient = { supportsImages: true, completeJson: async (r) => r.parse.parse({ ...reply, fields: { ...reply.fields, ...over } }) };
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
  // Amounts that do not add up are not checked by any sum either: the tax was copied wrong by both, without a word (measured).
  const loose = await read(true, { subtotal: "", taxAmount: "14.76" });
  for (const field of ["taxAmount", "total", "lines[0].net"]) expect(loose).toContainEqual({ field, code: "readers_disagree" });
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

it("a day that runs on to the next page takes the last date the previous page prints, read here or not", () => {
  expect(readLayoutPage(page(runsOn()))).toBeNull();
  expect(readLayoutPage(page(runsOn()), "03 Mar 26")!.lines).toEqual([
    { date: "03 Mar 26", description: "))) FICT KIOSK TEST TESTVILLE", amount: "-10.00", balance: "-74.50" },
  ]);
  const layout = readStatementLayout([
    { page: 1, rows: page(sample()) },
    { page: 2, rows: page(runsOn()) },
  ])!;
  expect(layout.pages[1]!.lines[0].date).toBe("03 Mar 26");
  // The first page has no day to take. One that was not understood still prints its days.
  const unknown = sample();
  unknown[4] = [[118, "TESTVILLE"], R("4.50", 400), [440, "see note"]];
  expect(readStatementLayout([{ page: 1, rows: page(runsOn()) }, { page: 2, rows: page(sample()) }])!.pages[0]).toBeNull();
  const after = readStatementLayout([{ page: 1, rows: page(unknown) }, { page: 2, rows: page(runsOn()) }])!;
  expect(after.pages.map((p) => p?.lines[0].date ?? null)).toEqual([null, "03 Mar 26"]);
  expect(after.carried).toEqual([null, { from: 0, lines: 1 }]);
});

const SIGNED: Cells = [[40, "Date"], [118, "Transaction"], R("Amount (£)", 400), R("Balance", 530)];
it("one column of signed amounts is read when the balances prove every sign, and left to the model when they do not", () => {
  const table = (...rows: [string, string, string, string][]): Cells[] => [
    [[40, "Balance brought forward"], R("£100.00", 530)],
    SIGNED,
    ...rows.map(([day, text, amount, balance]): Cells => [...(day ? [[40, day] as [number, string]] : []), [118, text], R(amount, 400), R(balance, 530)]),
    [[40, "Balance carried forward"], R(rows.at(-1)![3], 530)],
  ];
  const read = readLayoutPage(page(table(["06 Sep 2026", "FICT CAFE", "-20.00", "80.00"], ["", "INVENTED CLIENT", "+1,250.00", "1,330.00"], ["", "FICT RAIL", "£-30.00", "1,300.00"])))!;
  expect(read).toMatchObject({ openingBalance: "100.00", closingBalance: "1,300.00" });
  expect(read.lines.map(({ date, amount }) => [date, amount])).toEqual([["06 Sep 2026", "-20.00"], ["06 Sep 2026", "1,250.00"], ["06 Sep 2026", "-30.00"]]);
  // No signs printed: what went out is only told by the balance.
  expect(readLayoutPage(page(table(["06 Sep 2026", "FICT CAFE", "20.00", "80.00"])))).toBeNull();
});

it("a sign that no printed balance or total checks is said, and never counts as proven", async () => {
  const head = { bankName: "Pretend Bank", accountNumber: "", periodStart: "", periodEnd: "" };
  const row = (day: string, text: string, amount: string, balance = ""): Cells => [[40, day], [118, text], R(amount, 400), ...(balance ? [R(balance, 530)] : [])];
  const top: Cells[] = [[[40, "Pretend Bank"]], [[40, "Statement period 01/09/2026 to 30/09/2026"]]];
  const read = async (...rows: Cells[]) => {
    const { output } = (await readDocument("statement_read", await cellPdf([[...top, ...rows]]), inTurn(head).llm)) as { output: StatementReadingOutput };
    return { flagged: output.warnings.map(({ line, code }) => [line, code]), proven: output.textEvidence, amounts: output.pages[0].lines.map((l) => l.amount) };
  };
  const opening: Cells = [[40, "Balance brought forward"], R("100.00", 530)];
  // Nothing says what there was before the first one: a fee printed without its sign.
  expect(await read(SIGNED, row("02/09/2026", "MONTHLY FEE", "5.00", "995.00"), row("03/09/2026", "INTEREST", "1.20", "996.20"))).toEqual({ flagged: [[0, "balance_mismatch"]], proven: false, amounts: ["5.00", "1.20"] });
  // Two before the first balance, and one after the last.
  expect((await read(SIGNED, row("02/09/2026", "FICT RENT", "300.00"), row("02/09/2026", "FICT CAFE", "20.00", "680.00"), row("03/09/2026", "INVENTED CLIENT", "50.00", "730.00"))).flagged).toEqual([[0, "balance_mismatch"], [1, "balance_mismatch"]]);
  expect((await read(opening, SIGNED, row("02/09/2026", "INVENTED CLIENT", "50.00", "150.00"), row("03/09/2026", "FICT RENT", "30.00"))).flagged).toEqual([[1, "balance_mismatch"]]);
  expect(await read(opening, SIGNED, row("02/09/2026", "INVENTED CLIENT", "50.00", "150.00"), row("03/09/2026", "FICT RENT", "-30.00", "120.00"))).toMatchObject({ flagged: [], proven: true });
  // On a card what is owed goes up with a purchase.
  expect(await read([[40, "Credit limit"], R("£5,000.00", 530)], opening, SIGNED, row("02/09/2026", "FICT CAFE", "25.00", "125.00"))).toMatchObject({ flagged: [[null, "balance_mismatch"]], proven: false });
  // Two equal payments out also tie backwards, as money in: not when the days go up, nor when nothing else says so.
  const twice = (second: string) => ({ page: 1, openingBalance: "", closingBalance: "", lines: [["02/09/2026", "950.00"], [second, "900.00"]].map(([date, balance]) => ({ date, description: "FICT RENT", amount: "50.00", balance })) });
  expect(balanceBreaks(twice("03/09/2026"))).toEqual([1]);
  expect(balanceBreaks(twice("02/09/2026"))).toEqual([1]);
  expect(balanceBreaks(twice("01/09/2026"))).toEqual([]);
});

it("a day printed on the row above the amount is not covered with the day before, and one nobody can check is proposed with a warning", async () => {
  const line = (date: string, description: string, amount: string, balance: string) => ({ date, description, amount, balance });
  const read = async (heading: string, ...rows: string[]) => {
    const reply = {
      bankName: "Pretend Bank", accountNumber: "", periodStart: "01/09/2026", periodEnd: "30/09/2026", openingBalance: "100.00", closingBalance: "89.00",
      pages: [{ page: 1, openingBalance: "100.00", closingBalance: "89.00", lines: [line("06/09/2026", "FICT CAFE", "-5.00", "95.00"), line("", "FICT RAIL", "-6.00", "89.00")] }],
    };
    const text = ["Pretend Bank", "Statement 01/09/2026 to 30/09/2026", heading, "Balance brought forward   100.00", ...rows, "Balance carried forward   89.00"];
    const { output } = (await readDocument("statement_read", await cellPdf([text.map((r) => [[50, r]] as Cells)]), inTurn(reply).llm)) as { output: StatementReadingOutput };
    return { dates: output.pages[0].lines.map((l) => l.date), flagged: output.warnings.map((w) => w.line), proven: output.textEvidence };
  };
  const heading = "Date   Details   Sum   Balance";
  const first = ["06/09/2026   FICT CAFE", "card payment   -5.00   95.00"];
  expect(await read(heading, ...first, "19/09/2026   FICT RAIL", "card payment   -6.00   89.00")).toEqual({ dates: ["2026-09-06", ""], flagged: [1], proven: false });
  expect(await read(heading, ...first, "FICT RAIL", "card payment   -6.00   89.00")).toEqual({ dates: ["2026-09-06", "2026-09-06"], flagged: [], proven: true });
  // A row that is not found does not cast doubt on the next one: those in between are looked at with it.
  const lines = [line("06/09/2026", "FICT CAFE", "-5.00", "95.00"), line("", "FICT RAIL TO 0.00", "1,486.65", "1,581.65"), line("", "FICT RAIL", "-4.00", "1,577.65")];
  const glued = [heading, ...first, "FICT RAIL TO 0.001,486.65   1,581.65", "FICT RAIL   -4.00   1,577.65"].join("\n");
  expect(inheritDates([{ page: 1, openingBalance: "", closingBalance: "", lines }], new Map([[1, glued]]), new Set(), ".")).toEqual([{ page: 1, line: 1 }]);
  expect(lines.map(({ date }) => date)).toEqual(["06/09/2026", "06/09/2026", "06/09/2026"]);
  // Another day among its words may be its own.
  expect(await read(heading, ...first, "FICT RAIL ON 04 SEP", "card payment   -6.00   89.00")).toEqual({ dates: ["2026-09-06", "2026-09-06"], flagged: [1], proven: false });
});

it("a movement the model copies without its day takes the one above it, also from the page before; one it left out is said", async () => {
  const rows = (n: number, ...lines: string[]) => [`Pretend Bank   Page ${n}`, "Statement 01/09/2026 to 30/09/2026", "Date   Details   Sum   Balance", ...lines];
  const line = (date: string, amount: string, balance: string) => ({ date, description: "FICT CAFE", amount, balance });
  const header = { bankName: "Pretend Bank", accountNumber: "", periodStart: "01/09/2026", periodEnd: "30/09/2026", openingBalance: "", closingBalance: "" };
  const reply = (...lines: object[]) => ({ ...header, pages: [{ page: 1, openingBalance: "", closingBalance: "", lines }] });
  const file = await cellPdf([
    rows(1, "06/09/2026   FICT CAFE   -5.00   95.00", "FICT CAFE   -6.00   89.00").map((r) => [[50, r]] as Cells),
    rows(2, "FICT CAFE   -7.00   82.00", "08/09/2026   FICT CAFE   -8.00   74.00").map((r) => [[50, r]] as Cells),
  ]);
  const { llm } = inTurn(
    reply(line("06/09/2026", "-5.00", "95.00"), line("", "-6.00", "89.00")),
    reply(line("", "-7.00", "82.00"), line("", "-8.00", "74.00")),
  );
  const { output } = (await readDocument("statement_read", file, llm)) as { output: StatementReadingOutput };
  expect(output.pages.map((p) => p.lines.map((l) => l.date))).toEqual([["2026-09-06", "2026-09-06"], ["2026-09-06", ""]]);
  expect(output.warnings).toEqual([{ page: 2, line: 1, code: "not_in_document" }]);
  // The same when it was read outside.
  const answers = [reply(line("06/09/2026", "-5.00", "95.00"), line("", "-6.00", "89.00")), reply(line("", "-7.00", "82.00"), line("08/09/2026", "-8.00", "74.00"))];
  const external = { interpret: async (texts: string[], task: { parse: { parse(value: unknown): unknown } }) => texts.map(async (_, i) => task.parse.parse(answers[i])) } as unknown as DocumentInterpreter;
  const hybrid = (await readDocument("statement_read", file, inTurn().llm, { external })) as { output: StatementReadingOutput };
  expect(hybrid.output.pages.map((p) => p.lines.map((l) => l.date))).toEqual([["2026-09-06", "2026-09-06"], ["2026-09-06", "2026-09-08"]]);
  expect(hybrid.output.warnings).toEqual([]);
});

it("leaves out a page of terms when the balances tie without it, whatever numbers its prose holds", () => {
  const first = page([...top, ...sample().slice(1)]); // summary closing 64.50 D
  const skip = (...rest: Cells[][]) =>
    readStatementLayout([{ page: 1, rows: first }, ...rest.map((rows, i) => ({ page: i + 2, rows: page(rows) }))])!.skip;
  expect(skip(terms())).toEqual([false, true]);
  // Numbers in the prose do not stop it: the balances say it holds no movements.
  expect(skip(terms("charge 12.50"))).toEqual([false, true]);
  expect(skip(terms("lines open 8.00am to 8.00 pm"))).toEqual([false, true]);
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
  expect(output.pages[2].lines[0]).toEqual({ date: "2026-03-05", description: "DD GRIDWATT FICT", amount: "-10.00", balance: "-84.50" });
  expect([output.openingBalance, output.closingBalance]).toEqual(["-100.00", "-84.50"]);
  expect(output.warnings).toEqual([]);
  // A break between pages is flagged on the page, not a rejection.
  const broken = await run([[...head, ...sample().slice(1)], second, third("80.00", "90.00")]);
  expect(broken.output.pages).toHaveLength(3);
  expect(broken.output.warnings).toEqual([{ page: 3, line: null, code: "balance_mismatch" }]);
});

// ------------------------------------------- what the second real statement showed

it("a day that runs on from the previous page keeps where its date was printed", () => {
  const layout = readStatementLayout([
    { page: 1, rows: page(sample()) },
    { page: 2, rows: page(runsOn()) },
    { page: 3, rows: page(runsOn("74.50", "10.00", "84.50")) },
  ])!;
  // Page 2 prints no date: its movement took page 1's; page 3 still takes page 1's.
  expect(layout.carried).toEqual([null, { from: 0, lines: 1 }, { from: 0, lines: 1 }]);
  expect(layout.pages[2]!.lines[0].date).toBe("03 Mar 26");
  // A page that prints a date of its own gives its later pages that page instead.
  const dated = readStatementLayout([
    { page: 1, rows: page(sample()) },
    { page: 2, rows: page(runsOn("64.50", "10.00", "74.50", "05 Mar 26")) },
    { page: 3, rows: page(runsOn("74.50", "10.00", "84.50")) },
  ])!;
  expect(dated.carried).toEqual([null, null, { from: 1, lines: 1 }]);
});

it("end to end on statement E: terms with numbers left out, days across pages unflagged, the period read, no movement from the model", async () => {
  const dir = await mkdtemp(join(tmpdir(), "lh-e2e-e-"));
  try {
    const corpus = await generateFixtures({ outDir: dir, images: false });
    const entry = corpus.entries.find((e) => e.id === "statement-E")!;
    if (entry.kind !== "statement_read") throw new Error("not a statement");
    const bytes = new Uint8Array(await readFile(join(dir, entry.file)));
    const pages = await loadPdf(bytes);
    // The three shapes of the real statement are in the document.
    expect(pages.at(-1)!.text).toContain("8.00am to 8.00");
    expect(pages.at(-1)!.text).toContain("1.25%");
    expect(pages[1].text).toMatch(/^BALANCE BROUGHT FORWARD/m);
    expect(pages[3].text).toMatch(/^BALANCE BROUGHT FORWARD/m);
    expect(pages[0].text).toMatch(/^03 November to \d{2} December 2026$/m);
    // A model that would make movements up from any page it is asked to read.
    const asked: string[] = [];
    const llm: LlmClient = {
      supportsImages: true,
      async completeJson<T>(r: LlmRequest<T>) {
        const props = (r.schema.properties ?? {}) as Record<string, unknown>;
        if ("pages" in props) {
          asked.push("page");
          const made = Array.from({ length: 20 }, (_, i) => ({ date: "08 Dec 26", description: "TERM " + i, amount: "-8.00", balance: "" }));
          return r.parse.parse({ ...entry.expected, pages: [{ page: 1, openingBalance: "", closingBalance: "", lines: made }] });
        }
        asked.push("header");
        return r.parse.parse({ bankName: entry.expected.bankName, accountNumber: "", periodStart: "", periodEnd: "" });
      },
    };
    const { output } = (await readDocument("statement_read", { mimeType: "application/pdf", bytes }, llm)) as {
      output: StatementReadingOutput;
    };
    expect(asked).toEqual(["header"]);
    const { warnings, textEvidence, ...rest } = output;
    expect(warnings).toEqual([]);
    expect(textEvidence).toBe(true);
    // Exactly the true movements, page by page, in the form the app takes.
    const { warnings: _none, ...truth } = entry.expected;
    void _none;
    expect(rest).toEqual(forTheApp(truth));
    expect(output.periodStart).toBe("2026-11-03");
    expect(output.periodEnd).toMatch(/^2026-12-\d{2}$/);
    expect(output.openingBalance).toMatch(/^-\d+\.\d{2}$/);
    expect(output.closingBalance).toMatch(/^-?\d+\.\d{2}$/);
    expect(output.pages.map((p) => p.page)).toEqual([1, 2, 3, 4, 5]);
    expect(output.pages.flatMap((p) => p.lines).every((l) => /^\d{4}-\d{2}-\d{2}$/.test(l.date))).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 60000);

it("a page without a table whose balances do not tie is held: not read by the model, flagged, without movements", async () => {
  const head: Cells[] = [[[40, "Test Pretend Bank"]], [[40, "02 March to 31 March 2026"]]];
  // Prose with numbers between two tables that do not run on (64.50 D, then 80.00 D).
  const prose = terms("charge 12.50, lines open 8.00am to 8.00 pm, at 1.25% a month");
  const { llm, calls } = headerOnly();
  const { output } = (await readDocument(
    "statement_read",
    await cellPdf([[...head, ...sample().slice(1)], prose, runsOn("80.00", "10.00", "90.00", "05 Mar 26")]),
    llm,
  )) as { output: StatementReadingOutput };
  expect(calls).toHaveLength(1);
  expect(output.pages.map((p) => [p.page, p.lines.length])).toEqual([[1, 4], [2, 0], [3, 1]]);
  expect(output.warnings).toContainEqual({ page: 2, line: null, code: "balance_mismatch" });
  expect(output.warnings.every((w) => w.line === null)).toBe(true);
  // When the balances cannot be told (no summary, and it is the last page), it is held all the same.
  const last = await readDocument("statement_read", await cellPdf([[...head, ...sample().slice(1)], prose]), headerOnly().llm);
  const lastOut = last.output as StatementReadingOutput;
  expect(lastOut.pages.map((p) => [p.page, p.lines.length])).toEqual([[1, 4], [2, 0]]);
  expect(lastOut.warnings).toEqual([{ page: 2, line: null, code: "not_in_document" }]);
  // A table this reader does not know is a table all the same: that page still goes to the model.
  const other: Cells[] = [
    [[40, "Date"], [92, "Description"], [400, "Amount"], [480, "Balance"]],
    [[40, "05 Mar 26"], [92, "FICT SHOP"], [400, "-10.00"], [480, "-74.50"]],
  ];
  const mixed = headerOnly();
  await readDocument("statement_read", await cellPdf([[...head, ...sample().slice(1)], other]), mixed.llm).catch(() => null);
  expect(mixed.calls.some((c) => c.user.startsWith("Page 2\n"))).toBe(true);
});

it("a page read by the model whose movement amounts are none of them on it keeps only a page warning", async () => {
  const unknown = (amount: string) => [
    [[50, "NORTHWIND BANK   Account 12345678"]],
    [[50, "Statement 01/03/2026 to 31/03/2026"]],
    [[50, "Date   Details   Sum   Balance"]],
    [[50, "Brought forward   300.00"]],
    [[50, `01/03/2026   Train   -${amount}   ${(300 - +amount).toFixed(2)}`]],
    [[50, `Carried forward   ${(300 - +amount).toFixed(2)}`]],
  ] as Cells[];
  const reply = (amounts: string[]) => ({
    bankName: "NORTHWIND BANK",
    accountNumber: "12345678",
    periodStart: "01/03/2026",
    periodEnd: "31/03/2026",
    openingBalance: "300.00",
    closingBalance: "280.00",
    pages: [{ page: 1, openingBalance: "300.00", closingBalance: "280.00", lines: amounts.map((a) => ({ date: "01/03/2026", description: "Train", amount: "-" + a, balance: "" })) }],
  });
  const llm: LlmClient = {
    supportsImages: true,
    async completeJson<T>(r: LlmRequest<T>) {
      // Page 1 is read right; for page 2 the model makes up rows, every time it is asked.
      return r.parse.parse(r.user.startsWith("Page 1\n") ? reply(["20.00"]) : reply(["33.33", "44.44"]));
    },
  };
  const { output } = (await readDocument("statement_read", await cellPdf([unknown("20.00"), unknown("20.00")]), llm)) as {
    output: StatementReadingOutput;
  };
  expect(output.pages.map((p) => p.lines.length)).toEqual([1, 0]);
  expect(output.pages[1]).toMatchObject({ openingBalance: "", closingBalance: "" });
  expect(output.warnings.filter((w) => w.page === 2)).toEqual([{ page: 2, line: null, code: "not_in_document" }]);
});

it("in hybrid mode a table that ties to the penny is not asked outside; one that does not is, and the best reading stays", async () => {
  const outside = (answer: unknown) => {
    const interpret = vi.fn(async (texts: string[], task: { parse: { parse(value: unknown): unknown } }) =>
      texts.map(async () => (answer ? task.parse.parse(structuredClone(answer)) : null)),
    );
    return { interpret, external: { interpret } as unknown as DocumentInterpreter };
  };
  const { llm } = headerOnly();
  const good = outside(null);
  const tied = (await readDocument("statement_read", await cellPdf([[...top, ...sample().slice(1)]]), llm, { external: good.external })) as { output: StatementReadingOutput };
  expect(good.interpret).toHaveBeenCalledWith([], expect.anything(), expect.anything(), expect.anything());
  expect(tied.output.warnings).toEqual([]);

  // One amount is printed wrong: the page is asked, but an answer that ties no better does not replace the table.
  const broken = sample().slice(1).map((cells): Cells => cells.map(([x, text]) => [x, text === "10.00" ? "11.00" : text]));
  const file = await cellPdf([[...top, ...broken]]);
  const alone = (await readDocument("statement_read", file, llm)) as { output: StatementReadingOutput };
  const bad = outside({
    bankName: "", accountNumber: "", periodStart: "", periodEnd: "", openingBalance: "", closingBalance: "",
    pages: [{ page: 1, openingBalance: "", closingBalance: "", lines: [{ date: "02 Mar 26", description: "INVENTED", amount: "7.77", balance: "" }, { date: "", description: "B", amount: "x", balance: "8.88" }] }],
  });
  const kept = (await readDocument("statement_read", file, llm, { external: bad.external })) as { output: StatementReadingOutput };
  expect(bad.interpret.mock.calls[0][0]).toHaveLength(1);
  expect(alone.output.warnings.length).toBeGreaterThan(0);
  expect(kept.output).toEqual(alone.output);
});
