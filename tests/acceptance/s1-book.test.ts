/**
 * S1: a synthetic sole trader without GST, one whole year (2026), entered only through the route handlers and run in both
 * persistence modes. Every figure below is invented.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import { createWorld, pinDate, type World } from "./harness";
import { expectRulesSourced, openBooks, type OpenBooks } from "./books";
import { pdfBytes, replayRecorder, uploadForm, type Replay } from "./s1-flows";

// ------------------------------------------------------------------------------------------------------------------
// THE INPUTS OF THE YEAR. Amounts are integer pence, always positive; the category says which way the money goes.
// The expected tax figures below are plain arithmetic on this table: no app function is used to work them out.
// ------------------------------------------------------------------------------------------------------------------

type Category = "sales" | "other_income" | "stock" | "freight" | "premises" | "office" | "wages" | "fine" | "drawings" | "capital" | "closing_stock" | "own_use";
type Via = "statement" | "D1" | "D2" | "D3" | "D4" | "year_end";

interface Input { ref: string; via: Via; date: string; what: string; pence: number; category: Category; allowable: boolean }

const INPUTS: readonly Input[] = [
  // Statement lines of the bank account (coded through the tray).
  { ref: "S01", via: "statement", date: "2026-01-03", what: "Rent Q1", pence: 150_000, category: "premises", allowable: true },
  { ref: "S02", via: "statement", date: "2026-01-05", what: "Owner capital introduced", pence: 200_000, category: "capital", allowable: true },
  { ref: "S03", via: "statement", date: "2026-03-15", what: "Stock purchase at market", pence: 95_000, category: "stock", allowable: true },
  { ref: "S04", via: "statement", date: "2026-03-31", what: "Till takings Q1", pence: 480_000, category: "sales", allowable: true },
  { ref: "S05", via: "statement", date: "2026-04-02", what: "Rent Q2", pence: 150_000, category: "premises", allowable: true },
  { ref: "S06", via: "statement", date: "2026-04-10", what: "Phone contract", pence: 3_500, category: "office", allowable: true },
  { ref: "S07", via: "statement", date: "2026-06-10", what: "Owner drawing June", pence: 150_000, category: "drawings", allowable: true },
  { ref: "S08", via: "statement", date: "2026-06-18", what: "Sale of display racks", pence: 25_000, category: "other_income", allowable: true },
  { ref: "S09", via: "statement", date: "2026-06-30", what: "Till takings Q2", pence: 525_000, category: "sales", allowable: true },
  { ref: "S10", via: "statement", date: "2026-07-02", what: "Rent Q3", pence: 150_000, category: "premises", allowable: true },
  { ref: "S11", via: "statement", date: "2026-08-28", what: "Helper wages August", pence: 120_000, category: "wages", allowable: true },
  { ref: "S12", via: "statement", date: "2026-09-30", what: "Till takings Q3", pence: 610_000, category: "sales", allowable: true },
  { ref: "S13", via: "statement", date: "2026-10-02", what: "Rent Q4", pence: 150_000, category: "premises", allowable: true },
  { ref: "S14", via: "statement", date: "2026-10-15", what: "Phone contract", pence: 3_500, category: "office", allowable: true },
  { ref: "S15", via: "statement", date: "2026-11-05", what: "Parking and customs penalty", pence: 8_000, category: "fine", allowable: false },
  { ref: "S16", via: "statement", date: "2026-12-01", what: "Owner drawing December", pence: 150_000, category: "drawings", allowable: true },
  { ref: "S17", via: "statement", date: "2026-12-20", what: "Till takings Q4", pence: 390_000, category: "sales", allowable: true },
  // Uploaded purchase documents (one line of the table per coding line).
  { ref: "D1", via: "D1", date: "2026-02-10", what: "Harbour Wholesale Ltd HW-2026-014", pence: 180_000, category: "stock", allowable: true },
  { ref: "D2", via: "D2", date: "2026-05-12", what: "Island Freight Co IF-0875", pence: 24_000, category: "freight", allowable: true },
  { ref: "D3", via: "D3", date: "2026-07-09", what: "Channel Office Supplies COS-3321", pence: 9_600, category: "office", allowable: true },
  { ref: "D4a", via: "D4", date: "2026-12-15", what: "Jersey Property Services JPS-1190 rent", pence: 60_000, category: "premises", allowable: true },
  { ref: "D4b", via: "D4", date: "2026-12-15", what: "Jersey Property Services JPS-1190 phone", pence: 12_000, category: "office", allowable: true },
  // Answers to the year-end questions.
  { ref: "Y1", via: "year_end", date: "2026-12-31", what: "Closing stock counted at cost", pence: 120_000, category: "closing_stock", allowable: true },
  { ref: "Y2", via: "year_end", date: "2026-12-31", what: "Goods taken for own use at market value", pence: 15_000, category: "own_use", allowable: true },
];

/** How each document is read and paid. `bank`: approved as paid from the bank account; `statement`: left owing, then settled by a statement line; `unpaid`: owing at the year end. */
const DOCUMENTS = [
  { ref: "D1", supplier: "Harbour Wholesale Ltd", number: "HW-2026-014", date: "2026-02-10", payment: { how: "bank", on: "2026-02-20" } },
  { ref: "D2", supplier: "Island Freight Co", number: "IF-0875", date: "2026-05-12", payment: { how: "bank", on: "2026-05-20" } },
  { ref: "D3", supplier: "Channel Office Supplies", number: "COS-3321", date: "2026-07-09", payment: { how: "statement", on: "2026-08-03" } },
  { ref: "D4", supplier: "Jersey Property Services", number: "JPS-1190", date: "2026-12-15", payment: { how: "unpaid", on: null } },
] as const;

/** Template heading each category is coded to (books.ts maps the headings to accounts; the fine's account is made below). */
const HEADING_OF: Record<string, string> = {
  sales: "Sales", other_income: "Sundry income", stock: "Stock bought", freight: "Freight in", premises: "Premises",
  office: "Phone", wages: "Staff costs", fine: "Tax owed", drawings: "Owner drawings", capital: "Owner capital",
};

const sum = (rows: readonly Input[]) => rows.reduce((total, row) => total + row.pence, 0);
const where = (...categories: Category[]) => INPUTS.filter((row) => categories.includes(row.category));

/** Expected figures of the year, worked out from the table alone. */
const EXPECTED = (() => {
  const turnover = sum(where("sales", "other_income"));
  const purchases = sum(where("stock", "freight"));
  const closingStock = sum(where("closing_stock"));
  const openingStock = 0; // the first year of the books
  const costOfGoodsSold = openingStock + purchases - closingStock;
  const wages = sum(where("wages"));
  const office = sum(where("office"));
  const premises = sum(where("premises"));
  const allowableExpenses = wages + office + premises; // the fine is an expense in the books but not allowable
  const fines = sum(INPUTS.filter((row) => !row.allowable));
  const ownUse = sum(where("own_use"));
  const netProfit = turnover - costOfGoodsSold - allowableExpenses; // box 24
  const taxable = netProfit + ownUse; // boxes 26, 28 and 30 (no capital allowances, no losses, no Class 2 in S1)
  return { turnover, purchases, closingStock, openingStock, costOfGoodsSold, wages, office, premises, allowableExpenses, fines, ownUse, netProfit, taxable, accountingProfit: taxable - fines };
})();

/** Money through the bank account, signed, from the table: statement lines plus the documents paid out of it. */
const IN_CATEGORIES: Category[] = ["sales", "other_income", "capital"];
function bankLines(): Array<{ date: string; description: string; pence: number; source: string }> {
  const lines = INPUTS.filter((row) => row.via === "statement").map((row) => ({ date: row.date, description: row.what, pence: IN_CATEGORIES.includes(row.category) ? row.pence : -row.pence, source: row.ref }));
  for (const document of DOCUMENTS) {
    if (document.payment.how === "unpaid") continue;
    lines.push({ date: document.payment.on!, description: document.supplier, pence: -sum(INPUTS.filter((row) => row.via === document.ref)), source: document.ref });
  }
  return lines.sort((left, right) => left.date.localeCompare(right.date));
}
const pounds = (pence: number) => `${pence < 0 ? "-" : ""}${Math.trunc(Math.abs(pence) / 100)}.${String(Math.abs(pence) % 100).padStart(2, "0")}`;
const csvOf = (lines: ReturnType<typeof bankLines>) => ["Date,Description,Amount", ...lines.map((line) => `${line.date},${line.description},${pounds(line.pence)}`)].join("\n") + "\n";

const HALVES = [
  { from: "2026-01-01", to: "2026-06-30" },
  { from: "2026-07-01", to: "2026-12-31" },
].map((half) => ({ ...half, lines: bankLines().filter((line) => line.date >= half.from && line.date <= half.to) }));

// ------------------------------------------------------------------------------------------------------------------
// The run: every call below goes through a route handler. Nothing is posted to the ledger or the repositories directly.
// ------------------------------------------------------------------------------------------------------------------

interface Figure { key: string; value: unknown }
interface JournalEntry { id: string; sourceKind: string; sourceId: string; date: string; reversesEntryId: string | null; lines: Array<{ account: string; debitPence: number; creditPence: number }> }
interface Screen {
  year: { id: string };
  checks: Array<{ key: string; status: string; detail: string }>;
  taxBridge: { accountingProfitPence: number; addBacks: Array<{ label: string; pence: number }>; capitalAllowancesPence: number; taxableProfitPence: number };
  snapshot: { sha256: string; valid: boolean } | null;
}
interface PackView {
  pack: { id: string; status: string; figures: Figure[]; ruleRows: Array<{ name: string; sourceUrl: string; readOn: string }> };
  obligation: { status: string; filedOn: string | null; paidOn: string | null } | null;
}

interface Book {
  w: World;
  books: OpenBooks;
  replays: Replay[];
  /** The first and second answer of the actions, by name, for the "answers without an error" test. */
  answers: Array<{ name: string; first: number; second: number }>;
  /** Year-end checks still open once every answer that has a route was given. */
  openAfterAnswers: Array<{ key: string; detail: string }>;
  screenBeforeApproval: Screen;
  screen: Screen;
  packView: PackView;
  journal: JournalEntry[];
  trialBalance: Array<{ account: { key: string }; openingPence: number; movementPence: number; closingPence: number }>;
  domainEventFailures: number;
  documents: Array<{ id: string; status: string; invoiceId: string | null }>;
  tray: unknown[];
  bankAccountKey: string;
}

type Answer = { status: number; body: unknown; text: string };

async function runYear(w: World): Promise<Book> {
  const books = await openBooks(w, "S1");
  const { yearId, bankAccountId, headings } = books;
  const recorder = replayRecorder(w, yearId);
  const answers: Book["answers"] = [];
  /** Runs an action twice, keeps both statuses and the state between the runs. */
  const twice = async (name: string, action: () => Promise<Answer>) => {
    const done = await recorder.twice(name, action);
    answers.push({ name, first: done.first.status, second: done.second.status });
    return done;
  };
  const base = w.base;
  const yearEnd = (body: Record<string, unknown>) => w.call("POST", `${base}/year-end/${yearId}`, body);

  // The fine has no template heading of its own: add a category under "Depreciation" (a not-allowable parent) and map a spare heading to it.
  const fineAccount = await w.ok<{ key: string }>("POST", `${base}/ledger/accounts`, { name: "Fines and penalties", parentKey: "expense.depreciation" });
  await w.ok("PUT", `${base}/ledger/headings/${headings["Tax owed"]}`, { accountKey: fineAccount.key });
  // The tax identification number: the filing pack cannot be approved without it.
  await w.ok("PUT", `${base}/profile`, { identifiers: { tin: "123456" } });

  // 1. Upload the purchase documents, read them, check and approve them.
  for (const document of DOCUMENTS) {
    const bytes = pdfBytes(document.ref);
    const upload = await twice(`upload ${document.ref}`, () => w.call<{ id: string }>("POST", `${base}/documents`, undefined, { raw: uploadForm(`${document.ref}.pdf`, bytes) }));
    expect(upload.first.status, `upload ${document.ref}`).toBe(201);
    const documentId = (upload.first.body as { id: string }).id;
    const reading = await twice(`ocr ${document.ref}`, () => w.call("POST", `/api/documents/${documentId}/process`, {}));
    if (reading.first.status >= 300) {
      // PostgreSQL names an OCR job "ocr-job-<milliseconds>", so two readings in the same millisecond collide (reported by test 1c).
      // Move the pinned clock on so that the year can go on.
      vi.setSystemTime(new Date(Date.now() + 1_000));
      await w.ok("POST", `/api/documents/${documentId}/process`, {});
    }
    const listed = await w.ok<{ documents: Array<{ id: string; invoiceId: string | null }> }>("GET", `${base}/documents`);
    const invoiceId = listed.documents.find((row) => row.id === documentId)!.invoiceId!;
    const lines = INPUTS.filter((row) => row.via === document.ref);
    const total = pounds(sum(lines));
    await w.ok("PATCH", `/api/invoices/${invoiceId}/review`, {
      supplier: document.supplier, invoiceNumber: document.number, invoiceDate: document.date, dueDate: null,
      subtotal: total, taxAmount: "0.00", total, currencyReference: "GBP",
      coding: lines.map((row) => ({ headingId: headings[HEADING_OF[row.category]], amount: pounds(row.pence) })),
    });
    const payment = document.payment.how === "bank"
      ? { status: "paid", accountId: bankAccountId, paidOn: document.payment.on, amountDebited: total }
      : { status: "unpaid" };
    await twice(`approve ${document.ref}`, () => w.call("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment }));
  }

  // 2. The two statements of the bank account. The lines that pay approved invoices are already recorded; the rest wait in the tray.
  for (const half of HALVES) {
    const opening = HALVES.filter((other) => other.from < half.from).flatMap((other) => other.lines).reduce((total, line) => total + line.pence, 0);
    const closing = opening + half.lines.reduce((total, line) => total + line.pence, 0);
    const body = { accountId: bankAccountId, csv: csvOf(half.lines), period: { start: half.from, end: half.to, openingPence: opening, closingPence: closing, fileName: `statement-${half.from}.csv` } };
    await twice(`statement ${half.from}`, () => w.call("POST", `${base}/statement-imports`, body));
  }

  // 3. Code the tray. The line that pays document D3 settles the open invoice instead of taking a heading.
  const tray = await w.ok<Array<{ id: string; narrative: string; movementDate: string }>>("GET", `${base}/statement-imports/tray?yearId=${yearId}`);
  for (const row of tray) {
    const entry = INPUTS.find((input) => input.via === "statement" && input.what === row.narrative && input.date === row.movementDate);
    if (entry) {
      await twice(`code ${entry.ref}`, () => w.call("PATCH", `${base}/statement-imports/tray/${row.id}`, { headingId: headings[HEADING_OF[entry.category]] }));
      continue;
    }
    const items = await w.ok<Array<{ source: string; id: string; contactName: string | null; outstandingPence: number }>>("GET", `${base}/bank/open-items`);
    const item = items.find((candidate) => candidate.contactName === row.narrative);
    expect(item, `an open item for the tray line ${row.narrative}`).toBeDefined();
    const parts = [{ source: item!.source, itemId: item!.id, amountPence: Math.abs(item!.outstandingPence) }];
    await twice("allocate D3", () => w.call("POST", `${base}/bank/allocations`, { movementId: row.id, parts }));
  }

  // 4. Reconcile every statement period of the bank account.
  const periods = await w.ok<Array<{ period: { id: string; periodStart: string } }>>("GET", `${base}/bank/periods?accountId=${bankAccountId}`);
  for (const { period } of periods) await twice(`reconcile ${period.periodStart}`, () => w.call("PATCH", `${base}/bank/periods/${period.id}`, { action: "reconcile" }));

  // 5. The year-end questions that have a route, then whatever the screen still reports as open.
  await twice("year-end stock", () => yearEnd({ action: "stock", closingPence: EXPECTED.closingStock }));
  await twice("year-end own use", () => yearEnd({ action: "own_use", marketValuePence: EXPECTED.ownUse }));
  await twice("year-end confirm unpaid", () => yearEnd({ action: "confirm_unpaid", note: "One rent invoice is unpaid at the year end." }));
  let screen = await w.ok<Screen>("GET", `${base}/year-end/${yearId}`);
  if (screen.checks.some((check) => check.key === "assets_reviewed" && check.status === "open")) {
    await twice("year-end confirm assets", () => yearEnd({ action: "confirm_assets" }));
    screen = await w.ok<Screen>("GET", `${base}/year-end/${yearId}`);
  }
  const screenBeforeApproval = screen;
  const openAfterAnswers = screen.checks.filter((check) => check.status === "open").map(({ key, detail }) => ({ key, detail }));
  // A check that no route can answer is approved with the owner's note, as the year-end rules allow; the "blockers" test reports it.
  const notes = Object.fromEntries(openAfterAnswers.map((check) => [check.key, "Confirmed by the owner when approving the year."]));
  await twice("year approve", () => yearEnd({ action: "approve", notes }));
  screen = await w.ok<Screen>("GET", `${base}/year-end/${yearId}`);

  // 6. The self-employment pack: build, approve, mark filed, mark paid.
  const built = await twice("pack build", () => w.call<{ pack: { id: string } }>("POST", `${base}/filings/packs`, { kind: "self_employment", periodKey: "2026" }));
  expect(built.first.status, "pack build").toBe(201);
  const packId = (built.first.body as { pack: { id: string } }).pack.id;
  await twice("pack approve", () => w.call("POST", `${base}/filings/packs/${packId}/approve`, {}));
  await twice("pack filed", () => w.call("POST", `${base}/filings/packs/${packId}/filed`, { filedOn: "2027-01-20", reference: "ACK-0001" }));
  await twice("pack paid", () => w.call("POST", `${base}/filings/packs/${packId}/paid`, { paidOn: "2027-01-21", reference: "PAY-0001" }));

  return {
    w, books, replays: recorder.replays, answers, openAfterAnswers, screenBeforeApproval, screen,
    packView: await w.ok<PackView>("GET", `${base}/filings/packs/${packId}`),
    journal: await w.ok<JournalEntry[]>("GET", `${base}/ledger/journal`),
    trialBalance: (await w.ok<{ rows: Book["trialBalance"] }>("GET", `${base}/ledger/trial-balance?from=2026-01-01&to=2026-12-31`)).rows,
    domainEventFailures: await w.domainEventFailures(),
    documents: (await w.ok<{ documents: Book["documents"] }>("GET", `${base}/documents`)).documents,
    tray: await w.ok<unknown[]>("GET", `${base}/statement-imports/tray?yearId=${yearId}`),
    bankAccountKey: `bank:${bankAccountId}`,
  };
}

// ------------------------------------------------------------------------------------------------------------------
// Expected ledger, from the table
// ------------------------------------------------------------------------------------------------------------------

/** The account each category lands on and which side it is on in the books (debit positive). */
const LEDGER_OF: Record<Category, Array<{ account: string; side: 1 | -1 }>> = {
  sales: [{ account: "income.sales", side: -1 }],
  other_income: [{ account: "income.other", side: -1 }],
  stock: [{ account: "cos.purchases", side: 1 }],
  freight: [{ account: "cos.purchases", side: 1 }],
  premises: [{ account: "expense.premises", side: 1 }],
  office: [{ account: "expense.office", side: 1 }],
  wages: [{ account: "expense.wages", side: 1 }],
  fine: [{ account: "custom.fines_and_penalties", side: 1 }],
  drawings: [{ account: "owner_drawings", side: 1 }],
  capital: [{ account: "owner_capital", side: -1 }],
  closing_stock: [{ account: "stock", side: 1 }, { account: "cos.closing_stock", side: -1 }],
  own_use: [{ account: "owner_drawings", side: 1 }, { account: "income.own_use_goods", side: -1 }],
};

/** What each account should have moved by in the year (debit positive), from the table alone. */
function expectedMovements(bankKey: string): Map<string, number> {
  const moved = new Map<string, number>();
  const add = (account: string, pence: number) => moved.set(account, (moved.get(account) ?? 0) + pence);
  for (const row of INPUTS) for (const leg of LEDGER_OF[row.category]) add(leg.account, leg.side * row.pence);
  // Documents: owed to the supplier when read, paid down by the payment; what is left is what is owed at the year end.
  for (const document of DOCUMENTS) {
    const total = sum(INPUTS.filter((row) => row.via === document.ref));
    add("trade_creditors", document.payment.how === "unpaid" ? -total : 0);
  }
  add(bankKey, bankLines().reduce((total, line) => total + line.pence, 0));
  return moved;
}

/** Live entries: not a reversal and not reversed. */
const liveEntries = (journal: JournalEntry[]) => {
  const reversed = new Set(journal.flatMap((entry) => (entry.reversesEntryId ? [entry.reversesEntryId] : [])));
  return journal.filter((entry) => entry.reversesEntryId === null && !reversed.has(entry.id));
};
const hasLine = (entry: JournalEntry, account: string, side: 1 | -1, pence: number) =>
  entry.lines.some((line) => line.account === account && (side === 1 ? line.debitPence : line.creditPence) === pence);

// ------------------------------------------------------------------------------------------------------------------

describe.each(["memory", "postgres"] as const)("S1 sole trader without GST, %s", (mode) => {
  let book: Book | undefined;
  let world: World | undefined;
  let failure: unknown;
  let restoreDate: (() => void) | undefined;

  const ready = (): Book => {
    if (!book) throw new Error(`The S1 year did not run to the end: ${failure instanceof Error ? failure.message : String(failure)}`);
    return book;
  };
  const figure = (key: string) => ready().packView.pack.figures.find((candidate) => candidate.key === key)?.value;

  beforeAll(() => { restoreDate = pinDate("2027-01-15T10:00:00Z"); });
  afterAll(async () => {
    await world?.close();
    restoreDate?.();
  });

  it("1. the S1 year closes through routes only", async () => {
    world = await createWorld(mode, "s1");
    try {
      book = await runYear(world);
    } catch (error) {
      failure = error;
      throw error;
    }
    const { screen, packView, documents, tray } = book;
    expect(screen.checks.map((check) => check.key)).toEqual(expect.arrayContaining(["stock_entered", "bank_reconciled", "bank_covered", "tray_empty", "unpaid_lists_confirmed"]));
    // Every purchase document was read and approved; nothing waits in the tray.
    expect(documents.map((document) => document.status)).toEqual(DOCUMENTS.map(() => "approved"));
    expect(tray).toEqual([]);
    // The year is approved: a valid snapshot exists, and the filing pack rests on that same snapshot.
    expect(screen.snapshot?.valid).toBe(true);
    expect(figure("year_snapshot")).toBe(screen.snapshot?.sha256);
    // The pack was approved, then marked filed and paid on the obligation.
    expect(packView.pack.status).toBe("approved");
    expect(packView.obligation).toMatchObject({ status: "paid", filedOn: "2027-01-20", paidOn: "2027-01-21" });
  }, 600_000);

  it("1b. every year-end blocker has a route that answers it", () => {
    // Unpaid supplier invoices are reported as a check that stays open; src has confirmUnpaidSuppliers but no route calls it.
    expect(ready().openAfterAnswers).toEqual([]);
  });

  it("1c. every action answers without an error the first time and the second time", () => {
    // PostgreSQL: a second OCR reading in the same millisecond is refused (job id "ocr-job-<ms>"). Year end "own_use" answers 500 after posting.
    const refused = ready().answers.filter((answer) => answer.first >= 300 || answer.second >= 500);
    expect(refused).toEqual([]);
  });

  it("2. the pack's taxable profit equals the figure worked out from the table", () => {
    const { screen } = ready();
    const boxes: Record<string, number> = {
      box1: EXPECTED.turnover,
      box2: EXPECTED.openingStock,
      box3: EXPECTED.purchases,
      box4: EXPECTED.closingStock,
      box5: EXPECTED.costOfGoodsSold,
      box10: EXPECTED.wages,
      box15: EXPECTED.office,
      box16: EXPECTED.premises,
      box20: 0, box21: 0, box22: 0, // no Class 2 in S1
      box23: EXPECTED.allowableExpenses,
      box24: EXPECTED.netProfit,
      box25: EXPECTED.ownUse,
      box26: EXPECTED.netProfit + EXPECTED.ownUse,
      box27: 0, // no capital assets
      box28: EXPECTED.taxable,
      box29: 0, // no losses brought forward
      box30: EXPECTED.taxable,
    };
    for (const [key, pence] of Object.entries(boxes)) expect(figure(key), key).toBe(pence);
    // Every box that the table gives no input for is zero.
    for (const key of ["box6", "box7", "box8", "box9", "box11", "box12", "box13", "box14", "box17", "box18", "box19"]) expect(figure(key), key).toBe(0);
    expect(figure("workings_adjustments")).toBe(0);
    // The year-end bridge reaches the same taxable profit: the fine is in the accounts and added back.
    expect(screen.taxBridge.accountingProfitPence).toBe(EXPECTED.accountingProfit);
    expect(screen.taxBridge.addBacks.map((line) => line.pence)).toEqual([EXPECTED.fines]);
    expect(screen.taxBridge.capitalAllowancesPence).toBe(0);
    expect(screen.taxBridge.taxableProfitPence).toBe(EXPECTED.taxable);
  });

  it("3. no domain event failed, the books balance and every input has a live ledger entry", () => {
    const { journal, trialBalance, domainEventFailures, bankAccountKey } = ready();
    expect(domainEventFailures).toBe(0);
    expect(trialBalance.reduce((total, row) => total + row.movementPence, 0)).toBe(0);
    expect(trialBalance.reduce((total, row) => total + row.closingPence, 0)).toBe(0);
    for (const entry of journal) expect(entry.lines.reduce((total, line) => total + line.debitPence - line.creditPence, 0), `entry ${entry.id} balances`).toBe(0);

    // Each account moved by exactly what the table says (the suspense account is empty: everything was coded).
    const moved = new Map(trialBalance.map((row) => [row.account.key, row.movementPence]));
    for (const [account, pence] of expectedMovements(bankAccountKey)) expect(moved.get(account) ?? 0, account).toBe(pence);
    expect(moved.get("suspense") ?? 0).toBe(0);

    const live = liveEntries(journal);
    const find = (kind: string, date: string, account: string, side: 1 | -1, pence: number) => live.find((entry) => entry.sourceKind === kind && entry.date === date && hasLine(entry, account, side, pence));
    for (const row of INPUTS) {
      const kind = row.via === "statement" ? "movement" : row.via === "year_end" ? (row.category === "own_use" ? "private_use" : "stock") : "purchase_invoice";
      for (const leg of LEDGER_OF[row.category]) {
        expect(find(kind, row.date, leg.account, leg.side, row.pence), `${row.ref} ${row.what}: live ${kind} entry on ${leg.account}`).toBeDefined();
      }
      if (row.via === "statement") expect(find("movement", row.date, bankAccountKey, IN_CATEGORIES.includes(row.category) ? 1 : -1, row.pence), `${row.ref}: bank leg`).toBeDefined();
    }
    // The payments of the documents that were paid.
    for (const document of DOCUMENTS) {
      if (document.payment.how === "unpaid") continue;
      const total = sum(INPUTS.filter((row) => row.via === document.ref));
      expect(find("movement", document.payment.on, bankAccountKey, -1, total), `${document.ref}: payment from the bank`).toBeDefined();
      expect(find("movement", document.payment.on, "trade_creditors", 1, total), `${document.ref}: supplier paid`).toBeDefined();
    }
    // Nothing else: one live entry per statement line, per document, per payment and per year-end answer, with no duplicate.
    const paid = DOCUMENTS.filter((document) => document.payment.how !== "unpaid").length;
    const expectedCount = INPUTS.filter((row) => row.via === "statement").length + DOCUMENTS.length + paid + INPUTS.filter((row) => row.via === "year_end").length;
    expect(live.length).toBe(expectedCount);
  });

  it("4. every action run twice leaves the state as it was (NFR-1)", () => {
    const { replays } = ready();
    const names = replays.map((replay) => replay.name);
    const expectedNames = [
      ...DOCUMENTS.flatMap((document) => [`upload ${document.ref}`, `ocr ${document.ref}`, `approve ${document.ref}`]),
      ...HALVES.map((half) => `statement ${half.from}`),
      ...INPUTS.filter((row) => row.via === "statement" && row.what !== "Channel Office Supplies").map((row) => `code ${row.ref}`),
      "allocate D3",
      ...HALVES.map((half) => `reconcile ${half.from}`),
      "year-end stock", "year-end own use", "year-end confirm unpaid", "year approve",
      "pack build", "pack approve", "pack filed", "pack paid",
    ];
    expect(names.sort()).toEqual(expectedNames.sort());
    for (const replay of replays) expect(replay.after, `${replay.name}: the second run changed the state`).toBe(replay.before);
  });

  it("5. the pack lists its rule rows, each with a source and the date it was read (NFR-5)", () => {
    const rows = ready().packView.pack.ruleRows;
    expectRulesSourced(rows as never, [
      "contributions.class2_deductible_share",
      "contributions.class2_upper_rate",
      "contributions.standard_limit_monthly",
      "tax.capital_allowance_rate",
    ]);
  });
});
