/**
 * C1: a synthetic Jersey company (no GST, no employees), the year 2026 entered only through the real route handlers,
 * then 2027 opened. Run in memory and on PostgreSQL (PGlite). Every figure below is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import { createWorld, pinDate, type World } from "./harness";
import { expectRulesSourced, openBooks, type OpenBooks } from "./books";
import {
  closingOf, figuresFromTrialBalance, parseCsv, penceOfText, pounds, readTrialBalance, recorder, uploadForm,
  type Recorder,
} from "./c1-flows";

// ================================================================ the year's inputs, ONE table, integer pence

type HeadingName = "Sales" | "Sundry income" | "Stock bought" | "Freight in" | "Premises" | "Phone" | "Owner capital" | "Owner drawings";

/** A line of the bank statement. Money in is positive. The heading is what the owner codes it to in the tray. */
const STATEMENT_LINES: Array<{ date: string; description: string; pence: number; heading: HeadingName }> = [
  { date: "2026-01-05", description: "Shareholder subscription", pence: 1_000_000, heading: "Owner capital" },
  { date: "2026-01-20", description: "Director loan advance", pence: 500_000, heading: "Owner drawings" },
  { date: "2026-02-10", description: "Consulting fees Alder Ltd", pence: 1_200_000, heading: "Sales" },
  { date: "2026-03-03", description: "Office rent Q1", pence: -180_000, heading: "Premises" },
  { date: "2026-04-12", description: "Consulting fees Birch Ltd", pence: 950_000, heading: "Sales" },
  { date: "2026-05-02", description: "Bank interest", pence: 4_550, heading: "Sundry income" },
  { date: "2026-06-01", description: "Office rent Q2", pence: -180_000, heading: "Premises" },
  { date: "2026-06-20", description: "Director loan repayment", pence: -100_000, heading: "Owner drawings" },
  { date: "2026-07-08", description: "Consulting fees Cedar Ltd", pence: 1_425_000, heading: "Sales" },
  { date: "2026-09-01", description: "Office rent Q3", pence: -180_000, heading: "Premises" },
  { date: "2026-09-10", description: "Goods for resale Harbour Wholesale", pence: -200_000, heading: "Stock bought" },
  { date: "2026-10-14", description: "Consulting fees Alder Ltd", pence: 800_000, heading: "Sales" },
  { date: "2026-12-01", description: "Office rent Q4", pence: -180_000, heading: "Premises" },
];

/** Supplier documents: uploaded, read by the (fake) OCR, corrected in review, coded and approved. No GST. */
const INVOICES: Array<{ file: string; supplier: string; number: string; date: string; pence: number; heading: HeadingName; paid: boolean }> = [
  { file: "island-telecom.pdf", supplier: "Island Telecom Ltd", number: "IT-2026-03", date: "2026-03-15", pence: 9_000, heading: "Phone", paid: true },
  { file: "seaborne-freight.pdf", supplier: "Seaborne Freight Ltd", number: "SF-0912", date: "2026-09-12", pence: 24_000, heading: "Freight in", paid: true },
  { file: "channel-supplies.pdf", supplier: "Channel Supplies Ltd", number: "CS-7731", date: "2026-12-10", pence: 120_000, heading: "Stock bought", paid: false },
];

const CLOSING_STOCK_PENCE = 60_000;
const QUARTERS = [
  { start: "2026-01-01", end: "2026-03-31" }, { start: "2026-04-01", end: "2026-06-30" },
  { start: "2026-07-01", end: "2026-09-30" }, { start: "2026-10-01", end: "2026-12-31" },
];
const DIRECTOR_INPUT = { signingDirector: "A. Director", approvalDate: "2027-02-01", accountingPrinciples: "Prepared on a going concern basis from the company's own records." };

/** Independent arithmetic on the table above. */
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const statementBy = (...headings: HeadingName[]) => sum(STATEMENT_LINES.filter((line) => headings.includes(line.heading)).map((line) => line.pence));
const invoicesBy = (...headings: HeadingName[]) => sum(INVOICES.filter((invoice) => headings.includes(invoice.heading)).map((invoice) => invoice.pence));
const EXPECTED = (() => {
  const income = statementBy("Sales", "Sundry income");
  const costOfSales = -statementBy("Stock bought") + invoicesBy("Freight in", "Stock bought") - CLOSING_STOCK_PENCE;
  const expenses = -statementBy("Premises") + invoicesBy("Phone");
  const bank = sum(STATEMENT_LINES.map((line) => line.pence)) - sum(INVOICES.filter((invoice) => invoice.paid).map((invoice) => invoice.pence));
  const creditors = sum(INVOICES.filter((invoice) => !invoice.paid).map((invoice) => invoice.pence));
  const directorLoan = statementBy("Owner drawings");
  const shareCapital = statementBy("Owner capital");
  const profit = income - costOfSales - expenses;
  const assets = bank + CLOSING_STOCK_PENCE;
  return { income, costOfSales, expenses, profit, bank, creditors, directorLoan, shareCapital, assets, liabilities: creditors + directorLoan, netAssets: assets - creditors - directorLoan };
})();

/** The bank lines of the year in date order: the statement lines and the paid invoices (which the statement also shows). */
const BANK_LINES = [
  ...STATEMENT_LINES.map((line) => ({ date: line.date, description: line.description, pence: line.pence })),
  ...INVOICES.filter((invoice) => invoice.paid).map((invoice) => ({ date: invoice.date, description: `${invoice.supplier} ${invoice.number}`, pence: -invoice.pence })),
].sort((left, right) => left.date.localeCompare(right.date) || left.description.localeCompare(right.description));
const linesOf = (quarter: { start: string; end: string }) => BANK_LINES.filter((line) => line.date >= quarter.start && line.date <= quarter.end);
const balanceBefore = (date: string) => sum(BANK_LINES.filter((line) => line.date < date).map((line) => line.pence));

// ================================================================ the book of one mode

interface Book {
  w: World;
  restoreDate: () => void;
  books: OpenBooks;
  recorder: Recorder;
  packId?: string;
  year2027Id?: string;
  /** The year-end questions still open before approval, for the defect test below. */
  openBeforeApproval?: string[];
}

describe.each(["memory", "postgres"] as const)("C1 company book (%s)", (mode) => {
  let book: Book;
  const world = () => book.w;
  const base = () => book.w.base;
  const yearIds = () => [book.books.yearId, ...(book.year2027Id ? [book.year2027Id] : [])];

  beforeAll(async () => {
    const restoreDate = pinDate("2027-02-10T10:00:00Z");
    const w = await createWorld(mode, "c1");
    const books = await openBooks(w, "C1");
    book = { w, restoreDate, books, recorder: recorder(w, () => (book ? yearIds() : [books.yearId])) };
  }, 180_000);

  afterAll(async () => {
    if (!book) return;
    try { await book.w.close(); } finally { book.restoreDate(); }
  }, 60_000);

  // ------------------------------------------------------------ 1. the year, through routes only
  it("enters the 2026 company year through routes only, answers every year-end question and approves it", async () => {
    const w = world();
    const { again } = book.recorder;
    const { headings, bankAccountId, yearId } = book.books;

    // A company: share capital and the director's loan stand in for the template's owner headings.
    await w.ok("PUT", `${base()}/ledger/headings/${headings["Owner capital"]}`, { accountKey: "share_capital" });
    await w.ok("PUT", `${base()}/ledger/headings/${headings["Owner drawings"]}`, { accountKey: "director_loan" });

    // Supplier documents: upload, OCR, review (fields and coding), approve with the payment answer.
    for (const invoice of INVOICES) {
      const form = () => uploadForm(invoice.file, invoice.number);
      const upload = await again("document upload", () => w.call<{ id: string }>("POST", `${base()}/documents`, undefined, { raw: form() }));
      expect(upload.status, "first upload").toBe(201);
      const documentId = upload.body.id;
      // The PostgreSQL job repository names a job after Date.now(); the pinned clock must move so two jobs never share a name.
      vi.setSystemTime(new Date(Date.now() + 1000));
      const processed = await again("OCR process", () => w.call("POST", `/api/documents/${documentId}/process`, {}));
      expect(processed.status, `first OCR run: ${processed.text.slice(0, 300)}`).toBe(202);
      const listed = (await w.ok<{ documents: Array<{ id: string; invoiceId: string | null }> }>("GET", `${base()}/documents`)).documents;
      const invoiceId = listed.find((document) => document.id === documentId)?.invoiceId;
      expect(invoiceId, "OCR made an invoice draft").toBeTruthy();
      const review = await again("invoice review edit", () => w.call("PATCH", `/api/invoices/${invoiceId}/review`, {
        supplier: invoice.supplier, invoiceNumber: invoice.number, invoiceDate: invoice.date,
        subtotal: pounds(invoice.pence), taxAmount: "0.00", total: pounds(invoice.pence),
        coding: [{ headingId: headings[invoice.heading], amount: pounds(invoice.pence) }],
      }));
      expect(review.status, "review edit").toBe(200);
      const payment = invoice.paid ? { status: "paid", accountId: bankAccountId, paidOn: invoice.date, amountDebited: pounds(invoice.pence) } : { status: "unpaid" };
      const approved = await again("invoice approve", () => w.call("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment }));
      expect(approved.status, "first approval").toBe(200);
    }

    // The bank statements, one per quarter, each with the balances the statement shows.
    for (const quarter of QUARTERS) {
      const lines = linesOf(quarter);
      const csv = ["Date,Description,Amount", ...lines.map((line) => `${line.date},${line.description},${pounds(line.pence)}`)].join("\n");
      const closing = balanceBefore(quarter.start) + sum(lines.map((line) => line.pence));
      const body = { accountId: bankAccountId, csv, period: { start: quarter.start, end: quarter.end, openingPence: balanceBefore(quarter.start), closingPence: closing, fileName: `main-bank-${quarter.start}.csv` } };
      const imported = await again("statement import", () => w.call<{ imported: number; counts: { toImport: number; alreadyRecorded: number; alreadyImported: number }; fileAlreadyImported: boolean }>("POST", `${base()}/statement-imports`, body));
      expect(imported.status, "first import").toBe(201);
      const paidInQuarter = lines.filter((line) => INVOICES.some((invoice) => invoice.paid && invoice.date === line.date && `${invoice.supplier} ${invoice.number}` === line.description)).length;
      expect(imported.body.counts.alreadyRecorded, `${quarter.start}: the paid invoices are already recorded`).toBe(paidInQuarter);
      expect(imported.body.imported, `${quarter.start}: the other lines are new`).toBe(lines.length - paidInQuarter);
      const repeat = await w.call<{ imported: number; counts: { toImport: number; alreadyRecorded: number; alreadyImported: number }; fileAlreadyImported: boolean }>("POST", `${base()}/statement-imports`, body);
      expect(repeat.body.imported, "the same file again imports nothing").toBe(0);
      expect(repeat.body.counts.toImport).toBe(0);
      expect(repeat.body.counts.alreadyImported, "the lines it imported are recognised").toBe(lines.length - paidInQuarter);
      expect(repeat.body.counts.alreadyRecorded, "the paid invoices stay matched, not doubled").toBe(paidInQuarter);
    }

    // The tray: code every statement line the invoices did not already cover.
    const tray = await w.ok<Array<{ id: string; narrative: string }>>("GET", `${base()}/statement-imports/tray?yearId=${yearId}`);
    expect(tray.length, "the uncoded lines are the statement lines of the table").toBe(STATEMENT_LINES.length);
    for (const row of tray) {
      const line = STATEMENT_LINES.find((candidate) => candidate.description === row.narrative);
      expect(line, `tray line ${row.narrative} is in the table`).toBeDefined();
      const coded = await again("tray coding", () => w.call("PATCH", `${base()}/statement-imports/tray/${row.id}`, { headingId: headings[line!.heading] }));
      expect(coded.status, `coding ${row.narrative}`).toBeLessThan(300);
    }
    expect(await w.ok<unknown[]>("GET", `${base()}/statement-imports/tray?yearId=${yearId}`), "the tray is empty").toHaveLength(0);

    // Reconcile each statement period (the balances come from the table), then check the coverage by route.
    const periods = await w.ok<Array<{ period: { id: string; periodStart: string; periodEnd: string }; ties: boolean; differencePence: number | null }>>("GET", `${base()}/bank/periods?accountId=${bankAccountId}`);
    expect(periods).toHaveLength(QUARTERS.length);
    for (const row of periods) {
      expect(row.ties, `statement ${row.period.periodStart} to ${row.period.periodEnd} ties (difference ${row.differencePence})`).toBe(true);
      const reconciled = await again("reconcile statement period", () => w.call("PATCH", `${base()}/bank/periods/${row.period.id}`, { action: "reconcile" }));
      expect(reconciled.status, "reconcile").toBe(200);
    }
    const coverage = await w.ok<{ gaps: unknown[] }>("GET", `${base()}/bank/coverage?accountId=${bankAccountId}&from=2026-01-01&to=2026-12-31`);
    expect(coverage.gaps, "no gap in the bank cover of the year").toEqual([]);

    // The year-end questions.
    const stock = await again("year-end stock", () => w.call("POST", `${base()}/year-end/${yearId}`, { action: "stock", closingPence: CLOSING_STOCK_PENCE }));
    expect(stock.status, "stock").toBeLessThan(300);
    const assets = await again("year-end confirm assets", () => w.call("POST", `${base()}/year-end/${yearId}`, { action: "confirm_assets" }));
    expect(assets.status, "confirm assets").toBeLessThan(300);
    const unpaid = await again("year-end confirm unpaid", () => w.call("POST", `${base()}/year-end/${yearId}`, { action: "confirm_unpaid" }));
    expect(unpaid.status, "confirm unpaid").toBeLessThan(300);

    const screen = await w.ok<{ checks: Array<{ key: string; status: string; detail: string }>; unpaid: { creditors: { totalPence: number; ties: boolean }; debtors: { totalPence: number } }; stock: { closingPence: number } }>("GET", `${base()}/year-end/${yearId}`);
    const open = screen.checks.filter((check) => check.status === "open").map((check) => check.key);
    book.openBeforeApproval = open;
    expect(open, "no year-end question is left open").toEqual([]);
    expect(screen.unpaid.creditors.totalPence, "creditors at the year end").toBe(EXPECTED.creditors);
    expect(screen.unpaid.creditors.ties).toBe(true);
    expect(screen.stock.closingPence).toBe(CLOSING_STOCK_PENCE);

    // Approve without any note that would wave an open question through.
    const approved = await again("year approve", () => w.call<{ valid: boolean; sha256: string }>("POST", `${base()}/year-end/${yearId}`, { action: "approve" }));
    expect(approved.status, `approve: ${approved.text.slice(0, 300)}`).toBe(200);
    expect(approved.body.valid).toBe(true);

    // The accounts pack: the directors' details, build, approve, record as filed.
    const inputs = await again("pack inputs", () => w.call("PUT", `${base()}/filings/inputs`, { yearId, key: "company_accounts", value: DIRECTOR_INPUT }));
    expect(inputs.status).toBe(200);
    const built = await again("pack build", () => w.call<{ pack: { id: string; status: string; version: number } }>("POST", `${base()}/filings/packs`, { kind: "company_accounts", periodKey: "2026" }));
    expect(built.status, `pack build: ${built.text.slice(0, 300)}`).toBeLessThan(300);
    book.packId = built.body.pack.id;
    const pack = await w.ok<{ pack: { figures: Array<{ key: string; value: unknown }> } }>("GET", `${base()}/filings/packs/${book.packId}`);
    expect(pack.pack.figures.find((figure) => figure.key === "blockers"), "nothing blocks the approval").toBeUndefined();
    const packApproved = await again("pack approve", () => w.call<{ pack: { status: string } }>("POST", `${base()}/filings/packs/${book.packId}/approve`));
    expect(packApproved.status, `pack approve: ${packApproved.text.slice(0, 300)}`).toBe(200);
    expect(packApproved.body.pack.status).toBe("approved");
    const filed = await again("pack mark filed", () => w.call("POST", `${base()}/filings/packs/${book.packId}/filed`, { filedOn: "2027-02-10", reference: "C1-REF-2026" }));
    expect(filed.status, `mark filed: ${filed.text.slice(0, 300)}`).toBeLessThan(300);
  }, 600_000);

  // ------------------------------------------------------------ 2. the accounts pack equals the trial balance
  it("accounts pack figures equal the trial balance, and the profit equals the arithmetic on the input table", async () => {
    const w = world();
    const rows = await readTrialBalance(w, "2026-01-01", "2026-12-31");
    const tb = figuresFromTrialBalance(rows);

    // The input table, by plain arithmetic (also written out once: 43,795.50 income less 2,840.00 and 7,290.00).
    expect(EXPECTED.profit).toBe(3_366_550);
    expect(tb.incomePence).toBe(EXPECTED.income);
    expect(tb.costOfSalesPence).toBe(EXPECTED.costOfSales);
    expect(tb.expensesPence).toBe(EXPECTED.expenses);
    expect(tb.profitPence).toBe(EXPECTED.profit);
    expect(tb.assetsPence).toBe(EXPECTED.assets);
    expect(tb.liabilitiesPence).toBe(EXPECTED.liabilities);
    expect(tb.netAssetsPence).toBe(EXPECTED.netAssets);
    expect(tb.totalEquityPence).toBe(EXPECTED.shareCapital + EXPECTED.profit);
    expect(closingOf(rows, "share_capital")).toBe(-EXPECTED.shareCapital);
    expect(closingOf(rows, "director_loan")).toBe(-EXPECTED.directorLoan);
    expect(closingOf(rows, "trade_creditors")).toBe(-EXPECTED.creditors);
    expect(closingOf(rows, "stock")).toBe(CLOSING_STOCK_PENCE);
    const NOT_THIS_BOOK = ["expense.wages", "expense.employer_contributions", "wages_payable", "itis_payable", "social_security_payable", "gst_control"];
    expect(rows.filter((row) => NOT_THIS_BOOK.includes(row.account.key)), "a wage-free, GST-free year").toEqual([]);

    const view = await w.ok<{ pack: { figures: Array<{ key: string; kind: string; value: unknown }> } }>("GET", `${base()}/filings/packs/${book.packId}`);
    const figure = (key: string) => {
      const found = view.pack.figures.find((candidate) => candidate.key === key);
      expect(found, `pack figure ${key} exists`).toBeDefined();
      expect(found!.kind, `${key} is pence`).toBe("pence");
      expect(Number.isSafeInteger(found!.value), `${key} is an integer`).toBe(true);
      return found!.value as number;
    };
    expect(figure("turnover"), "turnover = income in the trial balance").toBe(tb.incomePence);
    expect(figure("profit_for_year"), "profit for the year = trial balance profit").toBe(tb.profitPence);
    expect(figure("profit_for_year")).toBe(EXPECTED.profit);
    expect(figure("total_assets")).toBe(tb.assetsPence);
    expect(figure("net_assets")).toBe(tb.netAssetsPence);
    expect(figure("share_capital")).toBe(-closingOf(rows, "share_capital"));
    expect(figure("director_loan")).toBe(-closingOf(rows, "director_loan"));

    // Total expenses, cost of sales and total equity are rows of the pack's own CSV, as the pack prints them.
    const download = await w.call("GET", `${base()}/filings/packs/${book.packId}/download?format=csv`);
    expect(download.status).toBe(200);
    const csv = parseCsv(download.text);
    const cell = (statement: string, label: string): number => {
      const row = csv.find((candidate) => candidate[0] === statement && candidate[1] === label);
      expect(row, `${statement} / ${label} is printed`).toBeDefined();
      return penceOfText(row![2]);
    };
    expect(cell("Profit and loss account", "Total income")).toBe(tb.incomePence);
    expect(cell("Profit and loss account", "Total cost of sales")).toBe(tb.costOfSalesPence);
    expect(cell("Profit and loss account", "Total expenses")).toBe(tb.expensesPence);
    expect(cell("Profit and loss account", "Profit for the year")).toBe(tb.profitPence);
    expect(cell("Balance sheet", "Total assets")).toBe(tb.assetsPence);
    expect(cell("Balance sheet", "Total money owed")).toBe(tb.liabilitiesPence);
    expect(cell("Balance sheet", "Total equity")).toBe(tb.totalEquityPence);
    expect(cell("Balance sheet", "Net assets (total assets less total money owed)")).toBe(tb.netAssetsPence);

    // The pack rests on the approved year, not on a draft one.
    expect(view.pack.figures.find((candidate) => candidate.key === "year_snapshot")?.value).not.toBe("not approved");
  }, 120_000);

  // ------------------------------------------------------------ 3. the next year opens with the same balance sheet
  it("opens 2027 and its opening balance sheet equals the 2026 closing balance sheet, line for line", async () => {
    const w = world();
    // Approving a year locks its ledger; the money year is closed by its own route, which also lets the next one be opened.
    const closed = await book.recorder.again("close the 2026 money year", () => w.call("PATCH", `${base()}/financial-years/${book.books.yearId}`, { status: "closed" }));
    expect(closed.status, `close 2026: ${closed.text.slice(0, 300)}`).toBe(200);
    const created = await book.recorder.again("create next financial year", () => w.call<{ id: string }>("POST", `${base()}/financial-years`, { startDate: "2027-01-01", endDate: "2027-12-31" }));
    expect(created.status, `create 2027: ${created.text.slice(0, 300)}`).toBe(201);
    book.year2027Id = created.body.id;
    const years = await w.ok<Array<{ id: string; startDate: string; endDate: string }>>("GET", `${base()}/financial-years`);
    expect(years.filter((year) => year.startDate === "2027-01-01"), "one 2027 year").toHaveLength(1);

    type Sheet = { report: { at: string; sections: Array<{ key: string; current: { pence: number }; lines: Array<{ key: string; current: { pence: number }; accounts: Array<{ key: string; current: { pence: number } }> }> }>; netAssets: { current: { pence: number } }; check: { balances: boolean; differencePence: number } } };
    const sheetAt = async (at: string) => (await w.ok<Sheet>("GET", `${base()}/reports/balance-sheet?at=${at}`)).report;
    const closing = await sheetAt("2026-12-31");
    const opening = await sheetAt("2027-01-01");
    expect(closing.check.balances, "2026 closing sheet balances").toBe(true);
    expect(opening.check.balances, "2027 opening sheet balances").toBe(true);

    const lines = (sheet: Sheet["report"], section: string) => Object.fromEntries(sheet.sections.find((candidate) => candidate.key === section)!.lines.map((line) => [line.key, line.current.pence]));
    const accounts = (sheet: Sheet["report"], section: string) => Object.fromEntries(sheet.sections.find((candidate) => candidate.key === section)!.lines.flatMap((line) => line.accounts.map((account) => [account.key, account.current.pence])));
    expect(lines(opening, "assets"), "assets line for line").toEqual(lines(closing, "assets"));
    expect(accounts(opening, "assets"), "assets account for account").toEqual(accounts(closing, "assets"));
    expect(lines(opening, "liabilities"), "liabilities line for line").toEqual(lines(closing, "liabilities"));
    expect(accounts(opening, "liabilities")).toEqual(accounts(closing, "liabilities"));
    expect(opening.netAssets.current.pence).toBe(closing.netAssets.current.pence);
    expect(opening.netAssets.current.pence).toBe(EXPECTED.netAssets);

    // Equity: capital and reserves carry over; the year's profit becomes profit brought forward and 2027 starts at nil.
    const closingEquity = lines(closing, "equity");
    const openingEquity = lines(opening, "equity");
    const { "equity.retained": closingRetained = 0, "equity.profit_year": closingProfit = 0, ...closingRest } = closingEquity;
    const { "equity.retained": openingRetained = 0, "equity.profit_year": openingProfit = 0, ...openingRest } = openingEquity;
    expect(openingRest, "capital and reserves carry over").toEqual(closingRest);
    expect(closingProfit, "2026 profit of the year").toBe(EXPECTED.profit);
    expect(closingRetained, "nothing was brought forward into 2026").toBe(0);
    expect(openingRetained, "2027 opens with the 2026 profit brought forward").toBe(closingRetained + closingProfit);
    expect(openingProfit, "2027 has no profit yet").toBe(0);
    expect(opening.sections.find((section) => section.key === "equity")!.current.pence, "total equity").toBe(closing.sections.find((section) => section.key === "equity")!.current.pence);

    // The ledger side: every balance-sheet account opens 2027 at its 2026 closing, and 2027 has no movement.
    const tb2026 = await readTrialBalance(w, "2026-01-01", "2026-12-31");
    const tb2027 = await readTrialBalance(w, "2027-01-01", "2027-12-31");
    for (const row of tb2026.filter((candidate) => candidate.account.type === "asset" || candidate.account.type === "liability" || candidate.account.type === "equity" || candidate.account.key.startsWith("bank:"))) {
      expect(tb2027.find((candidate) => candidate.account.key === row.account.key)?.openingPence, `${row.account.key} opens 2027 at its 2026 close`).toBe(row.closingPence);
    }
    expect(tb2027.reduce((total, row) => total + row.movementPence, 0), "2027 trial balance movement sums to 0").toBe(0);
    expect(tb2027.every((row) => row.movementPence === 0), "nothing moved in 2027 yet").toBe(true);
    const profit2027 = await w.ok<{ report: { netProfit: { current: { pence: number } } } }>("GET", `${base()}/reports/profit-and-loss?from=2027-01-01&to=2027-12-31`);
    expect(profit2027.report.netProfit.current.pence, "2027 profit starts at nil").toBe(0);

    // The year-end screen of the new year opens, and a first-year opening position is not a way to carry forward.
    const screen2027 = await w.call("GET", `${base()}/year-end/${book.year2027Id}`);
    expect(screen2027.status).toBe(200);
    const position = { action: "opening_position", input: { bank: [{ accountId: book.books.bankAccountId, pence: EXPECTED.bank }], stockPence: CLOSING_STOCK_PENCE } };
    const take = await book.recorder.again("opening position on 2027 (refused)", () => w.call("POST", `${base()}/year-end/${book.year2027Id}`, position));
    expect(take.status, `an opening position cannot be posted into the approved 2026 year: ${take.text.slice(0, 200)}`).toBeGreaterThanOrEqual(400);
  }, 300_000);

  // ------------------------------------------------------------ the unpaid supplier list has no confirming route
  it("clears the unpaid-suppliers year-end check by a route (not only by a note on approval)", async () => {
    // Regression guard: the "confirm_unpaid" action must also answer the unpaid-suppliers check, since no other route does.
    expect(book.openBeforeApproval).not.toContain("unpaid_suppliers_confirmed");
  });

  // ------------------------------------------------------------ 4. domain events and the trial balance
  it("raises no failed domain event and the trial balance sums to nil", async () => {
    const w = world();
    expect(await w.domainEventFailures()).toBe(0);
    for (const [from, to] of [[null, "2026-12-31"], ["2026-01-01", "2026-12-31"], ["2027-01-01", "2027-12-31"], [null, "2027-12-31"]] as const) {
      const rows = await readTrialBalance(w, from, to);
      expect(rows.reduce((total, row) => total + row.openingPence, 0), `opening sums to 0 (${from}..${to})`).toBe(0);
      expect(rows.reduce((total, row) => total + row.movementPence, 0), `movement sums to 0 (${from}..${to})`).toBe(0);
      expect(rows.reduce((total, row) => total + row.closingPence, 0), `closing sums to 0 (${from}..${to})`).toBe(0);
    }
    const tb = await w.ok<{ unmappedHeadings: Array<{ name: string }> }>("GET", `${base()}/ledger/trial-balance?from=2026-01-01&to=2026-12-31`);
    expect(tb.unmappedHeadings.map((heading) => heading.name).sort(), "only the template headings the book never used are unmapped").toEqual(["Loans", "Tax owed", "Tools"]);
  }, 120_000);

  // ------------------------------------------------------------ 5. idempotency (NFR-1)
  it("every action run twice produced no second record or entry", async () => {
    const { repeats } = book.recorder;
    const names = new Set(repeats.map((repeat) => repeat.name));
    for (const expected of [
      "document upload", "OCR process", "invoice review edit", "invoice approve", "statement import", "tray coding", "reconcile statement period",
      "year-end stock", "year-end confirm assets", "year-end confirm unpaid", "year approve", "pack inputs", "pack build", "pack approve", "pack mark filed", "close the 2026 money year", "create next financial year", "opening position on 2027 (refused)",
    ]) expect(names, `the action "${expected}" was run twice`).toContain(expected);
    expect((repeats.at(-1)!.after as { journal: string[] }).journal.length, "the snapshots see the ledger").toBeGreaterThan(10);
    for (const repeat of repeats) {
      expect(repeat.secondStatus, `${repeat.name}: the second run is not a server error`).toBeLessThan(500);
      expect(repeat.after, `${repeat.name}: the second run changed state (first ${repeat.firstStatus}, second ${repeat.secondStatus})`).toEqual(repeat.before);
    }
  }, 120_000);

  // ------------------------------------------------------------ 6. rule rows (NFR-5)
  it("lists sourced rule rows on the accounts pack and on the corporate return pack", async () => {
    const w = world();
    const accounts = await w.ok<{ pack: { ruleRows: Parameters<typeof expectRulesSourced>[0] } }>("GET", `${base()}/filings/packs/${book.packId}`);
    expectRulesSourced(accounts.pack.ruleRows, ["company.accounts_months_after_period_end"]);

    // The return worksheet reads the same year; its own rule rows are sourced too, and its figures are the trial balance in whole pounds.
    await w.ok("PUT", `${base()}/filings/inputs`, { yearId: book.books.yearId, key: "corporate_return", value: { sicCode: "70229" } });
    const built = await w.ok<{ pack: { id: string } }>("POST", `${base()}/filings/packs`, { kind: "corporate_return", periodKey: "2026" });
    const view = await w.ok<{ pack: { ruleRows: Parameters<typeof expectRulesSourced>[0]; figures: Array<{ key: string; value: unknown }> } }>("GET", `${base()}/filings/packs/${built.pack.id}`);
    expectRulesSourced(view.pack.ruleRows, ["tax.corporate_return_due", "tax.company_standard_rate"]);
    const wholePounds = (pence: number) => Math.trunc(pence / 100) + (pence % 100 >= 50 ? 1 : 0);
    const figure = (key: string) => view.pack.figures.find((candidate) => candidate.key === key)?.value;
    expect(figure("gross_turnover")).toBe(wholePounds(EXPECTED.income));
    expect(figure("accounting_profit")).toBe(wholePounds(EXPECTED.profit));
  }, 120_000);
});

