/**
 * S2: a synthetic sole trader registered for GST from 2026-07-01 (invoice scheme, quarterly), entered only through the route
 * handlers, run on the in-memory and on the PostgreSQL (PGlite) persistence. Every name and amount is invented.
 *
 * The GST figures the packs must show are worked out below, in this file, from the table of invoices with plain arithmetic at the
 * stated rate (5%); no application function computes an expected value.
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
  allocate, approvePack, approvePurchase, boxOf, buildGstPack, closing, enterPurchase, importStatement, invoiceIdOf, issueCredit, issueSale, markFiled, markPaid,
  movementId, openItems, processDocument, readPack, reconcilePeriod, reviewPurchase, snapshot, trialBalance, uploadDocument,
  type ImportedStatement, type PackSummary, type PurchaseSpec, type SaleSpec, type Statement, type StatementLine,
} from "./s2-flows";

// ------------------------------------------------------------------ the invented year (pence)

const REGISTERED_FROM = "2026-07-01";
const GST_NUMBER = "S2-GST-0001";
const TIN = "S2-TIN-0001";

/** Sales invoices. One invoice is dated before the registration: it carries no GST. A credit note is on a one-line standard invoice. */
const SALES: SaleSpec[] = [
  { key: "JUN", customer: "Pier Cafe", date: "2026-06-15", lines: [{ description: "Chandlery order", netPence: 40_000, treatment: "standard" }], paidOn: "2026-07-02" },
  { key: "A", customer: "Gorey Boats", date: "2026-07-10", lines: [{ description: "Repair work", netPence: 100_000, treatment: "standard" }, { description: "Export spares", netPence: 20_000, treatment: "zero_rated" }], paidOn: "2026-07-15" },
  { key: "B", customer: "St Aubin Deli", date: "2026-08-05", lines: [{ description: "Catering supply", netPence: 33_333, treatment: "standard" }, { description: "Insurance recharge", netPence: 10_000, treatment: "exempt" }], paidOn: "2026-08-25" },
  { key: "C", customer: "Corbiere Kayaks", date: "2026-09-12", lines: [{ description: "Kayak service", netPence: 25_050, treatment: "standard" }], credit: { date: "2026-09-25", grossPence: 10_500 }, paidOn: "2026-10-05" },
  { key: "D", customer: "Gorey Boats", date: "2026-10-08", lines: [{ description: "Repair work", netPence: 80_000, treatment: "standard" }, { description: "Export spares", netPence: 15_000, treatment: "zero_rated" }], paidOn: "2026-11-02" },
  { key: "E", customer: "St Aubin Deli", date: "2026-11-14", lines: [{ description: "Catering supply", netPence: 12_345, treatment: "standard" }, { description: "Insurance recharge", netPence: 5_000, treatment: "exempt" }] },
  { key: "F", customer: "Corbiere Kayaks", date: "2026-12-15", lines: [{ description: "Kayak service", netPence: 60_000, treatment: "standard" }] },
];

/** Supplier invoices, gross as printed. Each is at most 250.00 so none needs the supplier's GST number. One is dated before the registration. */
const PURCHASES: PurchaseSpec[] = [
  { key: "P0", supplier: "Old Stationers", invoiceNumber: "OS-1", date: "2026-06-20", codings: [{ heading: "Phone", grossPence: 6_000, treatment: "standard" }] },
  { key: "P1", supplier: "Harbour Stationers", invoiceNumber: "HS-101", date: "2026-07-20", codings: [{ heading: "Stock bought", grossPence: 12_600, treatment: "standard" }], paidOn: "2026-07-30" },
  { key: "P2", supplier: "Island Fuel", invoiceNumber: "IF-202", date: "2026-08-18", codings: [{ heading: "Stock bought", grossPence: 10_000, treatment: "standard" }, { heading: "Freight in", grossPence: 5_000, treatment: "zero_rated" }], paidOn: "2026-09-01" },
  { key: "P3", supplier: "Marina Rentals", invoiceNumber: "MR-303", date: "2026-09-09", codings: [{ heading: "Premises", grossPence: 18_000, treatment: "exempt" }], paidOn: "2026-10-10" },
  { key: "P4", supplier: "Harbour Stationers", invoiceNumber: "HS-104", date: "2026-10-22", codings: [{ heading: "Phone", grossPence: 25_000, treatment: "standard" }], paidOn: "2026-11-05" },
  // The supplier prints its own GST figure on this one (the 400 is what 5/105 of 8,400 gives, by hand).
  { key: "P5", supplier: "Island Fuel", invoiceNumber: "IF-205", date: "2026-11-30", codings: [{ heading: "Stock bought", grossPence: 8_400, treatment: "standard", gstPence: 400 }], paidOn: "2026-12-05" },
  { key: "P6", supplier: "Marina Rentals", invoiceNumber: "MR-306", date: "2026-12-10", codings: [{ heading: "Premises", grossPence: 4_000, treatment: "zero_rated" }] },
];

const Q3 = { key: "2026-Q3", from: "2026-07-01", to: "2026-09-30", paidOn: "2026-10-20", filedOn: "2026-10-25" };
const Q4 = { key: "2026-Q4", from: "2026-10-01", to: "2026-12-31", paidOn: "2027-01-18", filedOn: "2027-01-15" };
const TODAY = "2027-01-20T10:00:00Z";

// ------------------------------------------------------------------ the expected figures, by plain arithmetic

/** Output GST on a net amount at 5%, to the nearest penny, halves up. */
const outputGst = (netPence: number) => Math.round(netPence * 5 / 100);
/** The GST inside a gross amount at 5%: 5/105 of it. */
const inputGst = (grossPence: number) => Math.round(grossPence * 5 / 105);

interface Boxes { box1: number; box2: number; box3: number; box4: number; box5: number; box6: number; box7: number; box8: number }

function expectedBoxes(from: string, to: string): Boxes {
  const inside = (date: string) => date >= from && date <= to && date >= REGISTERED_FROM;
  let box1 = 0, box2 = 0, box4 = 0, box6 = 0, box7 = 0;
  for (const sale of SALES) {
    if (inside(sale.date)) {
      for (const line of sale.lines) {
        if (line.treatment === "exempt") continue;
        box1 += line.netPence;
        if (line.treatment === "zero_rated") box2 += line.netPence;
        else box6 += outputGst(line.netPence);
      }
    }
    if (sale.credit && inside(sale.credit.date)) {
      // Only one-line standard-rated invoices are credited here, so the whole credit is standard-rated.
      box6 -= inputGst(sale.credit.grossPence);
      box1 -= sale.credit.grossPence - inputGst(sale.credit.grossPence);
    }
  }
  for (const purchase of PURCHASES) {
    if (!inside(purchase.date)) continue;
    for (const coding of purchase.codings) {
      const gst = coding.treatment === "standard" ? (coding.gstPence ?? inputGst(coding.grossPence)) : 0;
      box4 += coding.grossPence - gst;
      box7 += gst;
    }
  }
  return { box1, box2, box3: box1 - box2, box4, box5: 0, box6, box7, box8: box6 - box7 };
}

const saleGross = (sale: SaleSpec) => sale.lines.reduce((sum, line) => sum + line.netPence + (sale.date >= REGISTERED_FROM && line.treatment === "standard" ? outputGst(line.netPence) : 0), 0);
const purchaseGross = (purchase: PurchaseSpec) => purchase.codings.reduce((sum, coding) => sum + coding.grossPence, 0);
const purchaseTax = (purchase: PurchaseSpec) => purchase.date < REGISTERED_FROM ? 0 : purchase.codings.reduce((sum, coding) => sum + (coding.treatment === "standard" ? (coding.gstPence ?? inputGst(coding.grossPence)) : 0), 0);

const EXPECTED = { q3: expectedBoxes(Q3.from, Q3.to), q4: expectedBoxes(Q4.from, Q4.to) };

/** The self-employment figures of the year, by plain arithmetic on the table: GST is not income or cost, so every figure is net of it. */
const CLOSING_STOCK = 15_000;
const YEAR = (() => {
  const net = (purchase: PurchaseSpec, headings: string[]) => purchase.codings.filter((coding) => headings.includes(coding.heading))
    .reduce((sum, coding) => sum + coding.grossPence - (purchase.date >= REGISTERED_FROM && coding.treatment === "standard" ? (coding.gstPence ?? inputGst(coding.grossPence)) : 0), 0);
  const sum = (headings: string[]) => PURCHASES.reduce((total, purchase) => total + net(purchase, headings), 0);
  const turnover = SALES.reduce((total, sale) => total + sale.lines.reduce((lineTotal, line) => lineTotal + line.netPence, 0) - (sale.credit ? sale.credit.grossPence - inputGst(sale.credit.grossPence) : 0), 0);
  const purchases = sum(["Stock bought", "Freight in"]);
  const office = sum(["Phone"]);
  const premises = sum(["Premises"]);
  return { turnover, purchases, office, premises, profit: turnover - (purchases - CLOSING_STOCK) - office - premises };
})();

// ------------------------------------------------------------------ the statements, from the same table

function statementLines(from: string, to: string): StatementLine[] {
  const lines: StatementLine[] = [];
  for (const sale of SALES) {
    if (sale.paidOn && sale.paidOn >= from && sale.paidOn <= to) lines.push({ date: sale.paidOn, narrative: `Receipt sale ${sale.key}`, amountPence: saleGross(sale) - (sale.credit?.grossPence ?? 0) });
  }
  for (const purchase of PURCHASES) {
    if (purchase.paidOn && purchase.paidOn >= from && purchase.paidOn <= to) lines.push({ date: purchase.paidOn, narrative: `Payment purchase ${purchase.key}`, amountPence: -purchaseGross(purchase) });
  }
  for (const quarter of [{ ...Q3, owed: EXPECTED.q3.box8 }, { ...Q4, owed: EXPECTED.q4.box8 }]) {
    if (quarter.paidOn >= from && quarter.paidOn <= to) lines.push({ date: quarter.paidOn, narrative: `GST return ${quarter.key}`, amountPence: -quarter.owed });
  }
  return lines.sort((left, right) => left.date.localeCompare(right.date));
}

function statementOf(start: string, end: string, openingPence: number): Statement {
  return { start, end, openingPence, lines: statementLines(start, end) };
}
const sumOf = (lines: StatementLine[]) => lines.reduce((sum, line) => sum + line.amountPence, 0);
const STATEMENT_A = statementOf("2026-01-01", "2026-09-30", 0);
const STATEMENT_B = statementOf("2026-10-01", "2026-12-31", sumOf(STATEMENT_A.lines));
const STATEMENT_C = statementOf("2027-01-01", "2027-01-31", sumOf(STATEMENT_A.lines) + sumOf(STATEMENT_B.lines));

// ------------------------------------------------------------------ the book, entered once per mode

type Mode = "memory" | "postgres";

/** `initial` is the state before the first run, kept only when the action had already been done once (the first run is then a repeat too). */
interface Replay { action: string; first: number; second: number; before: unknown; after: unknown; initial?: unknown }
interface GstView { return: { boxes: number[] }; settlement: { kind: string; amountPence: number }; checks: { canApprove: boolean; blockers: unknown[] } }
interface Answer<T> { status: number; body: T; text: string }
interface Quarter { built: PackSummary; approvedStatus: number; filedStatus: number; paidStatus: number; view: Answer<GstView> }

interface Book {
  w: World;
  books: OpenBooks;
  issued: Map<string, { id: string; serialNumber: number; grossPence: number; gstPence: number }>;
  imports: ImportedStatement[];
  quarters: { q3: Quarter; q4: Quarter };
  gstControl: { beforePayments: number; afterQ3Payment: number; afterBoth: number; upToJune: number };
  finalRows: Awaited<ReturnType<typeof trialBalance>>;
  gstReport: { charged: { pence: number }; reclaimed: { pence: number }; paid: { pence: number }; owed: { pence: number } };
  schemeCheck: Answer<{ allowed: boolean; turnoverPence: number }>;
  replays: Replay[];
  yearEnd: YearEnd;
}

/** What the 2026 year-end and the self-employment pack show, read through routes once both returns are filed. */
interface YearEndCheck { key: string; status: string; detail: string }
interface YearEnd {
  /** The screen after both returns were filed, the questions that have a route were answered and both GST periods were locked. */
  checksBeforeApproval: YearEndCheck[];
  /** What was still open then, and approved with the owner's note. */
  openAfterAnswers: string[];
  screen: { snapshot: { sha256: string; valid: boolean } | null; checks: YearEndCheck[] };
  answers: Array<{ name: string; status: number }>;
  pack: { id: string; status: string; figures: Array<{ key: string; value: unknown }>; ruleRows: Array<{ name: string; sourceUrl: string; readOn: string }> };
  nextYearId: string;
}

/** Runs an action, looks at the state, runs it again, looks again. `run` answers the status of the call. */
async function replayOf(w: World, yearIds: string[], action: string, run: () => Promise<number>, options: { alreadyDone?: boolean } = {}): Promise<Replay> {
  const initial = options.alreadyDone ? await snapshot(w, yearIds) : undefined;
  const first = await run();
  const before = await snapshot(w, yearIds);
  const second = await run();
  const after = await snapshot(w, yearIds);
  return { action, first, second, before, after, ...(initial === undefined ? {} : { initial }) };
}

const serialOf = new Map<string, number>();

/** Imports a statement, settles each line against an open item (or codes the GST payment to the GST account) and returns the movements. */
async function importAndSettle(w: World, books: OpenBooks, statement: Statement, yearId = books.yearId): Promise<{ imported: ImportedStatement; movements: Map<string, string> }> {
  const imported = await importStatement(w, books, statement);
  const items = await openItems(w);
  const movements = new Map<string, string>();
  for (const line of statement.lines) {
    const movement = await movementId(w, yearId, line.narrative);
    movements.set(line.narrative, movement);
    if (line.narrative.startsWith("GST return")) {
      await w.ok("PATCH", `${w.base}/statement-imports/tray/${movement}`, { headingId: books.headings["Tax owed"] });
    } else if (line.narrative.startsWith("Receipt sale ")) {
      const sale = SALES.find((candidate) => `Receipt sale ${candidate.key}` === line.narrative)!;
      const item = items.find((candidate) => candidate.source === "sales_invoice" && candidate.reference === `INV-${String(serialOf.get(sale.key)).padStart(4, "0")}`);
      if (!item) throw new Error(`no open sales invoice for ${line.narrative}`);
      expect(item.outstandingPence, `${line.narrative}: the invoice owes what the table says`).toBe(line.amountPence);
      await allocate(w, movement, item, line.amountPence);
    } else {
      const purchase = PURCHASES.find((candidate) => `Payment purchase ${candidate.key}` === line.narrative)!;
      const item = items.find((candidate) => candidate.source === "purchase_invoice" && candidate.reference === purchase.invoiceNumber);
      if (!item) throw new Error(`no open supplier invoice for ${line.narrative}`);
      expect(item.outstandingPence, `${line.narrative}: the invoice owes what the table says`).toBe(line.amountPence);
      await allocate(w, movement, item, -line.amountPence);
    }
  }
  return { imported, movements };
}

const gstView = (w: World, from: string, to: string) => w.call<GstView>("GET", `${w.base}/gst/returns?from=${from}&to=${to}`);

const must = async <T extends { status: number; text: string }>(label: string, result: Promise<T> | T): Promise<T> => {
  const done = await result;
  if (done.status >= 300) throw new Error(`${label} answered ${done.status}: ${done.text.slice(0, 300)}`);
  return done;
};

async function buildBook(mode: Mode): Promise<Book> {
  const w = await createWorld(mode, "s2");
  const books = await openBooks(w, "S2");
  const yearIds = [books.yearId];
  const replays: Replay[] = [];

  // Warm-up, see the report: on PostgreSQL the registry's open-item sources only see this world's data when the registry module is
  // first loaded by a bank route, not by the first domain event (an invoice approval). Reading the open items first does that.
  await openItems(w);

  // The business details the GST return needs, and the heading that carries payments to and refunds from Revenue Jersey.
  await w.ok("PUT", `${w.base}/profile`, { identifiers: { gstNumber: GST_NUMBER, tin: TIN } });
  await w.ok("PUT", `${w.base}/ledger/headings/${books.headings["Tax owed"]}`, { accountKey: "gst_control" });

  // Sales invoices and the credit note.
  const issued = new Map<string, { id: string; serialNumber: number; grossPence: number; gstPence: number }>();
  for (const sale of SALES) {
    const invoice = await issueSale(w, sale);
    issued.set(sale.key, invoice);
    serialOf.set(sale.key, invoice.serialNumber);
    if (sale.credit) await issueCredit(w, invoice.id, sale.credit);
  }

  // Supplier invoices: upload, read, review with the GST, approve as unpaid. The first one is also replayed step by step.
  const purchaseInvoice = new Map<string, string>();
  for (const purchase of PURCHASES) {
    const tax = purchaseTax(purchase);
    if (purchase.key !== "P1") {
      const entered = await enterPurchase(w, books, purchase, tax);
      purchaseInvoice.set(purchase.key, entered.invoiceId);
      await must(`approval of ${purchase.key}`, approvePurchase(w, entered.invoiceId));
      continue;
    }
    let documentId = "";
    replays.push(await replayOf(w, yearIds, "upload of the same document bytes", async () => {
      const uploaded = await uploadDocument(w, purchase.key);
      if (uploaded.status < 300) documentId = uploaded.body.id;
      return uploaded.status;
    }));
    replays.push(await replayOf(w, yearIds, "reading (OCR process) of a document", async () => (await processDocument(w, documentId)).status));
    const invoiceId = await invoiceIdOf(w, documentId);
    purchaseInvoice.set(purchase.key, invoiceId);
    replays.push(await replayOf(w, yearIds, "review of the same figures", async () => (await reviewPurchase(w, books, invoiceId, purchase, tax)).status));
    replays.push(await replayOf(w, yearIds, "approval of a supplier invoice", async () => (await approvePurchase(w, invoiceId)).status));
  }
  const upToJune = closing(await trialBalance(w, "2026-01-01", "2026-06-30"), "gst_control");
  const beforePayments = closing(await trialBalance(w, "2026-01-01", "2027-03-31"), "gst_control");

  // Statement A: customers pay, suppliers are paid.
  const imports: ImportedStatement[] = [];
  const a = await importAndSettle(w, books, STATEMENT_A);
  imports.push(a.imported);
  const closingA = STATEMENT_A.openingPence + sumOf(STATEMENT_A.lines);
  replays.push(await replayOf(w, yearIds, "statement import of the same file", async () => (await w.call("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv: a.imported.csv, period: { start: STATEMENT_A.start, end: STATEMENT_A.end, openingPence: STATEMENT_A.openingPence, closingPence: closingA } })).status, { alreadyDone: true }));
  const p1Line = STATEMENT_A.lines.find((line) => line.narrative === "Payment purchase P1")!;
  replays.push(await replayOf(w, yearIds, "allocation of a statement line to an invoice", async () => (await w.call("POST", `${w.base}/bank/allocations`, { movementId: a.movements.get(p1Line.narrative), parts: [{ source: "purchase_invoice", itemId: purchaseInvoice.get("P1"), amountPence: p1Line.amountPence }] })).status, { alreadyDone: true }));
  replays.push(await replayOf(w, yearIds, "reconciliation of a statement period", async () => (await w.call("PATCH", `${w.base}/bank/periods/${a.imported.statementPeriodId}`, { action: "reconcile" })).status));

  // The 2026-Q3 return: the GST screen, then the pack built, approved and filed, each step replayed.
  const q3View = await gstView(w, Q3.from, Q3.to);
  const schemeCheck = await w.call<{ allowed: boolean; turnoverPence: number }>("GET", `${w.base}/gst/scheme-check?scheme=cash&date=2027-01-01`);
  const q3 = await runQuarter(w, yearIds, replays, Q3, q3View, true);
  const yearScreen = () => w.ok<{ checks: YearEndCheck[]; snapshot: { sha256: string; valid: boolean } | null }>("GET", `${w.base}/year-end/${books.yearId}`);

  // Statement B pays the Q3 return; the Q3 payment is recorded as paid.
  const b = await importAndSettle(w, books, STATEMENT_B);
  imports.push(b.imported);
  await reconcilePeriod(w, b.imported.statementPeriodId);
  q3.paidStatus = (await replayPaid(w, yearIds, replays, q3.built.id, Q3.paidOn, EXPECTED.q3.box8, true)).first;
  const afterQ3Payment = closing(await trialBalance(w, "2026-01-01", "2027-03-31"), "gst_control");

  // The 2026-Q4 return.
  const q4View = await gstView(w, Q4.from, Q4.to);
  const q4 = await runQuarter(w, yearIds, replays, Q4, q4View, false);

  // Both returns are filed: the 2026 year closes. The Q4 payment is a January item and belongs to the next year.
  const yearEnd = await closeYear(w, books, yearScreen);
  yearIds.push(yearEnd.nextYearId);

  // Statement C pays the Q4 return, in the 2027 year.
  const c = await importAndSettle(w, books, STATEMENT_C, yearEnd.nextYearId);
  imports.push(c.imported);
  await reconcilePeriod(w, c.imported.statementPeriodId);
  q4.paidStatus = (await replayPaid(w, yearIds, replays, q4.built.id, Q4.paidOn, EXPECTED.q4.box8, false)).first;

  const finalRows = await trialBalance(w, "2026-01-01", "2027-03-31");
  const gstReport = (await w.ok<{ report: Book["gstReport"] }>("GET", `${w.base}/reports/gst?from=2026-07-01&to=2027-03-31`)).report;
  return {
    w, books, issued, imports, quarters: { q3, q4 }, finalRows, gstReport, schemeCheck, replays,
    yearEnd,
    gstControl: { upToJune, beforePayments, afterQ3Payment, afterBoth: closing(finalRows, "gst_control") },
  };
}

/** The questions of the 2026 year that have a route, the owner's approval, the self-employment pack, then the next year opened. */
async function closeYear(w: World, books: OpenBooks, screen: () => Promise<{ checks: YearEndCheck[]; snapshot: YearEnd["screen"]["snapshot"] }>): Promise<YearEnd> {
  const yearEnd = (body: Record<string, unknown>) => w.call("POST", `${w.base}/year-end/${books.yearId}`, body);
  const answers: YearEnd["answers"] = [];
  const answer = async (name: string, body: Record<string, unknown>) => { answers.push({ name, status: (await must(name, yearEnd(body))).status }); };
  await answer("year-end stock", { action: "stock", closingPence: CLOSING_STOCK });
  await answer("year-end confirm unpaid", { action: "confirm_unpaid", note: "Two supplier invoices and two customer invoices are unpaid at the year end." });
  answers.push({ name: "customers still owing confirmed", status: (await must("customers still owing confirmed", w.call("POST", `${w.base}/sales/unpaid-confirmation`, { from: "2026-01-01", to: "2026-12-31" }))).status });
  // Recording a return as filed does not lock its period, and a GST period that ends on the year's last day cannot be locked before the
  // year is approved (approval refuses a locked last day). So `gst_periods_filed` is still open here and is approved with the owner's note;
  // approving locks the year, after which the check is done. See finding 11 of the evidence.
  const checksBeforeApproval = (await screen()).checks;
  // A check no route can answer is approved with the owner's note, as the year-end rules allow; the test reports which.
  const openAfterAnswers = checksBeforeApproval.filter((check) => check.status === "open").map((check) => check.key);
  await answer("year approve", { action: "approve", notes: Object.fromEntries(openAfterAnswers.map((key) => [key, "Confirmed by the owner when approving the year."])) });
  const after = await screen();

  const built = await must("self-employment pack build", w.call<{ pack: { id: string } }>("POST", `${w.base}/filings/packs`, { kind: "self_employment", periodKey: "2026" }));
  const packId = built.body.pack.id;
  await must("self-employment pack approve", w.call("POST", `${w.base}/filings/packs/${packId}/approve`, {}));
  const pack = (await w.ok<{ pack: YearEnd["pack"] }>("GET", `${w.base}/filings/packs/${packId}`)).pack;

  // The 2026 year is closed and the 2027 year opened, so the January items have a year to go in.
  await w.ok("PATCH", `${w.base}/financial-years/${books.yearId}`, { status: "closed" });
  const next = await w.ok<{ id: string }>("POST", `${w.base}/financial-years`, { startDate: "2027-01-01", endDate: "2027-12-31" });
  return { checksBeforeApproval, openAfterAnswers, screen: after, answers, pack, nextYearId: next.id };
}

async function runQuarter(w: World, yearIds: string[], replays: Replay[], quarter: typeof Q3, view: Answer<GstView>, withReplays: boolean): Promise<Quarter> {
  let built!: PackSummary;
  const build = async () => { const r = await buildGstPack(w, quarter.key); built = r.pack; return r.status; };
  if (withReplays) replays.push(await replayOf(w, yearIds, "GST pack build", build)); else await build();
  const approve = async () => (await approvePack(w, built.id)).status;
  const filed = async () => (await markFiled(w, built.id, quarter.filedOn)).status;
  let approvedStatus: number;
  let filedStatus: number;
  if (withReplays) {
    const approveReplay = await replayOf(w, yearIds, "GST pack approval", approve);
    replays.push(approveReplay);
    approvedStatus = approveReplay.first;
    const filedReplay = await replayOf(w, yearIds, "marking a GST return filed", filed);
    replays.push(filedReplay);
    filedStatus = filedReplay.first;
  } else {
    approvedStatus = await approve();
    filedStatus = await filed();
  }
  return { built, approvedStatus, filedStatus, paidStatus: 0, view };
}

async function replayPaid(w: World, yearIds: string[], replays: Replay[], packId: string, paidOn: string, amountPence: number, withReplay: boolean): Promise<{ first: number }> {
  const paid = async () => (await markPaid(w, packId, paidOn, amountPence)).status;
  if (!withReplay) return { first: await paid() };
  const replay = await replayOf(w, yearIds, "marking a GST return paid", paid);
  replays.push(replay);
  return { first: replay.first };
}

// ------------------------------------------------------------------ the checks

const sumOfBoxes = (key: keyof Boxes) => EXPECTED.q3[key] + EXPECTED.q4[key];

/** Net of every standard-rated and zero-rated sale, less the net of credit notes, whether or not the business was registered yet. */
function taxableTurnover(): number {
  let net = 0;
  for (const sale of SALES) {
    net += sale.lines.filter((line) => line.treatment !== "exempt").reduce((sum, line) => sum + line.netPence, 0);
    if (sale.credit) net -= sale.credit.grossPence - inputGst(sale.credit.grossPence);
  }
  return net;
}

describe.each(["memory", "postgres"] as const)("S2 book (%s)", (mode) => {
  let restore: () => void;
  let book: Book;
  beforeAll(async () => {
    restore = pinDate(TODAY);
    book = await buildBook(mode);
  }, 900_000);
  afterAll(async () => { await book?.w.close(); restore?.(); });

  it("S2 GST year through routes only: not registered before 2026-07-01, registered after, both returns filed and paid", async () => {
    const { w, issued, quarters, gstControl, imports } = book;
    // Before the registration date there is no GST on the books; after it there is.
    expect(issued.get("JUN")!.gstPence, "the June invoice carries no GST").toBe(0);
    expect(issued.get("JUN")!.grossPence).toBe(40_000);
    expect(gstControl.upToJune, "gst_control is empty at 2026-06-30").toBe(0);
    for (const sale of SALES) {
      expect(issued.get(sale.key)!.grossPence, `invoice ${sale.key} gross`).toBe(saleGross(sale));
      if (sale.date >= REGISTERED_FROM) expect(issued.get(sale.key)!.gstPence, `invoice ${sale.key} carries GST`).toBe(sale.lines.reduce((sum, line) => sum + (line.treatment === "standard" ? outputGst(line.netPence) : 0), 0));
    }
    expect(imports.map((statement) => statement.period.lines.length), "three statements entered").toEqual([STATEMENT_A.lines.length, STATEMENT_B.lines.length, STATEMENT_C.lines.length]);
    // Every step of both returns answered, and each obligation ended paid with its dates.
    for (const [name, quarter, dates] of [["Q3", quarters.q3, Q3], ["Q4", quarters.q4, Q4]] as const) {
      expect([quarter.approvedStatus, quarter.filedStatus, quarter.paidStatus], `${name} approve, filed, paid`).toEqual([200, 200, 200]);
      const read = await readPack(w, quarter.built.id);
      expect(read.pack.status, `${name} pack`).toBe("approved");
      expect(read.obligation, `${name} obligation`).toMatchObject({ status: "paid", filedOn: dates.filedOn, paidOn: dates.paidOn });
    }
    // What is still open at the end is exactly what the table leaves unpaid.
    const open = await openItems(w);
    const unpaidSales = SALES.filter((sale) => !sale.paidOn).map((sale) => saleGross(sale));
    const unpaidPurchases = PURCHASES.filter((purchase) => !purchase.paidOn).map((purchase) => -purchaseGross(purchase));
    expect(open.filter((item) => item.source === "sales_invoice").map((item) => item.outstandingPence).sort((x, y) => x - y)).toEqual(unpaidSales.sort((x, y) => x - y));
    expect(open.filter((item) => item.source === "purchase_invoice").map((item) => item.outstandingPence).sort((x, y) => x - y)).toEqual(unpaidPurchases.sort((x, y) => x - y));
  }, 120_000);

  for (const [name, which, boxes, quarter] of [["2026-Q3", "q3", EXPECTED.q3, Q3], ["2026-Q4", "q4", EXPECTED.q4, Q4]] as const) {
    it(`independent GST figures: the ${name} pack shows the hand-worked boxes and the amount payable`, async () => {
      const read = (await readPack(book.w, book.quarters[which].built.id)).pack;
      const actual = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((box) => [`box${box}`, boxOf(read, box)]));
      expect(actual, `${name} boxes of the pack`).toEqual(boxes);
      expect(boxes.box8, "the hand-worked figure is a payment").toBeGreaterThan(0);
      expect(read.payPence, `${name} amount payable in the pack`).toBe(boxes.box8);
      expect(read.figures.find((figure) => figure.key === "period_from")!.value).toBe(quarter.from);
      expect(read.figures.find((figure) => figure.key === "period_to")!.value).toBe(quarter.to);
    }, 120_000);

    it(`independent GST figures: the GST screen (gst/returns) for ${name} shows the same boxes and settlement`, () => {
      const { view } = book.quarters[which];
      expect(view.status, view.text.slice(0, 200)).toBe(200);
      expect(view.body.return.boxes, `${name} boxes of the GST screen`).toEqual([boxes.box1, boxes.box2, boxes.box3, boxes.box4, boxes.box5, boxes.box6, boxes.box7, boxes.box8]);
      expect(view.body.settlement, `${name} settlement on the GST screen`).toEqual({ kind: "payable", amountPence: boxes.box8 });
      expect(view.body.checks.canApprove, `${name} has no blocker`).toBe(true);
    });

    it(`rule rows: the ${name} pack names the GST rules it used, each with a source and the day it was read`, async () => {
      const read = (await readPack(book.w, book.quarters[which].built.id)).pack;
      expectRulesSourced(read.ruleRows as never, ["gst.return_due", "gst.standard_rate"]);
    }, 120_000);
  }

  it("the GST screen's scheme check counts the taxable sales of the 12 months before the date", () => {
    const { schemeCheck } = book;
    expect(schemeCheck.status, schemeCheck.text.slice(0, 200)).toBe(200);
    expect(schemeCheck.body.allowed).toBe(true);
    expect(schemeCheck.body.turnoverPence, "taxable sales of 2026 by hand, the unregistered June sale included").toBe(taxableTurnover());
  });

  it("the GST account report agrees with the two returns and the two payments", () => {
    const { gstReport } = book;
    // The GST account report: charged and reclaimed over both quarters, what was paid, and nothing owed.
    expect(Math.abs(gstReport.charged.pence), "charged").toBe(sumOfBoxes("box6"));
    expect(Math.abs(gstReport.reclaimed.pence), "reclaimed").toBe(sumOfBoxes("box7"));
    expect(Math.abs(gstReport.paid.pence), "paid to Revenue Jersey").toBe(sumOfBoxes("box8"));
    expect(gstReport.owed.pence, "owed after both payments").toBe(0);
  }, 120_000);

  it("the GST control account is 0 after both payments (and was not before)", async () => {
    const { gstControl, finalRows } = book;
    // A credit balance is negative in the trial balance: what is owed to Revenue Jersey.
    expect(gstControl.beforePayments, "both returns owed, nothing paid").toBe(-(sumOfBoxes("box8")));
    expect(gstControl.beforePayments).not.toBe(0);
    expect(gstControl.afterQ3Payment, "only the Q4 return still owed").toBe(-EXPECTED.q4.box8);
    expect(gstControl.afterQ3Payment).not.toBe(0);
    expect(gstControl.afterBoth, "after both payments").toBe(0);
    expect(closing(finalRows, "gst_control")).toBe(0);
  }, 120_000);

  it("the trial balance sums to 0, the bank agrees with the last statement, and no domain event failed", async () => {
    const { w, finalRows, books } = book;
    expect(finalRows.reduce((sum, row) => sum + row.closingPence, 0), "closing balances").toBe(0);
    expect(finalRows.reduce((sum, row) => sum + row.movementPence, 0), "movements").toBe(0);
    const bankKey = finalRows.find((row) => row.account.key.startsWith("bank:"))!.account.key;
    expect(bankKey).toBe(`bank:${books.bankAccountId}`);
    expect(closing(finalRows, bankKey), "bank in the ledger = closing balance of the last statement").toBe(STATEMENT_C.openingPence + sumOf(STATEMENT_C.lines));
    expect(await w.domainEventFailures()).toBe(0);
  }, 120_000);

  it("a GST pack lists each warning once, and a settlement payment makes no warning of its own", async () => {
    for (const quarter of [book.quarters.q3, book.quarters.q4]) {
      const read = (await readPack(book.w, quarter.built.id)).pack;
      const notes = String(read.figures.find((figure) => figure.key === "warnings")?.value ?? "");
      const sentences = notes.split(/(?<=\.) /).filter(Boolean);
      expect(sentences, `notes: ${notes}`).toEqual([...new Set(sentences)]);
      expect(notes, "the Q3 payment is not an unmarked GST line in Q4").not.toMatch(/not marked as on a sale or a purchase/);
    }
  }, 120_000);

  it("the 2026 year closes once both returns are filed: every check is answered, gst_periods_filed is done, the snapshot is valid", () => {
    const { yearEnd } = book;
    expect(yearEnd.answers.map((answer) => answer.name)).toEqual(["year-end stock", "year-end confirm unpaid", "customers still owing confirmed", "year approve"]);
    expect(yearEnd.answers.filter((answer) => answer.status >= 300)).toEqual([]);
    // The only check no route can answer before approval is the GST one, approved with the owner's note (finding 11 of the evidence).
    expect(yearEnd.openAfterAnswers).toEqual(["gst_periods_filed"]);
    expect(yearEnd.screen.checks.filter((check) => check.status === "open")).toEqual([]);
    const filed = yearEnd.screen.checks.find((check) => check.key === "gst_periods_filed")!;
    expect(filed.status).toBe("done");
    expect(filed.detail).toBe("Every GST return in this range is filed.");
    expect(yearEnd.screen.snapshot?.valid).toBe(true);
    expect(yearEnd.pack.status).toBe("approved");
    expect(yearEnd.pack.figures.find((figure) => figure.key === "year_snapshot")!.value, "the pack rests on the approved year").toBe(yearEnd.screen.snapshot?.sha256);
  });

  it("the self-employment pack shows the figures worked out from the table of invoices alone", () => {
    const figure = (key: string) => book.yearEnd.pack.figures.find((candidate) => candidate.key === key)?.value;
    const boxes: Record<string, number> = {
      box1: YEAR.turnover, box2: 0, box3: YEAR.purchases, box4: CLOSING_STOCK, box5: YEAR.purchases - CLOSING_STOCK,
      box15: YEAR.office, box16: YEAR.premises, box23: YEAR.office + YEAR.premises,
      box24: YEAR.profit, box25: 0, box26: YEAR.profit, box27: 0, box28: YEAR.profit, box29: 0, box30: YEAR.profit,
    };
    for (const [key, pence] of Object.entries(boxes)) expect(figure(key), key).toBe(pence);
    for (const key of ["box6", "box7", "box8", "box9", "box10", "box11", "box12", "box13", "box14", "box17", "box18", "box19", "box20", "box21", "box22"]) expect(figure(key), key).toBe(0);
    expect(figure("workings_adjustments"), "the year-end bridge reaches the same taxable profit").toBe(0);
    expect(figure("workings_bridge_taxable")).toBe(YEAR.profit);
  });

  it("the self-employment pack lists its rule rows, each with a source and the date it was read (NFR-5)", () => {
    expectRulesSourced(book.yearEnd.pack.ruleRows as never, ["contributions.class2_deductible_share", "tax.capital_allowance_rate"]);
  });

  const REPLAYS = [
    "upload of the same document bytes", "reading (OCR process) of a document", "review of the same figures", "approval of a supplier invoice",
    "statement import of the same file", "allocation of a statement line to an invoice", "reconciliation of a statement period",
    "GST pack build", "GST pack approval", "marking a GST return filed", "marking a GST return paid",
  ];
  for (const action of REPLAYS) {
    it(`idempotency: ${action} run twice leaves the records and the ledger as they were`, () => {
      const replay = book.replays.find((candidate) => candidate.action === action);
      expect(replay, `${action} was run twice`).toBeDefined();
      expect(replay!.first, "the first run worked").toBeLessThan(300);
      expect(replay!.second, "the second run is refused or repeats the answer, never a failure").toBeLessThan(500);
      expect(replay!.after).toEqual(replay!.before);
      if (replay!.initial !== undefined) expect(replay!.before, "the repeat of what was already done changed nothing either").toEqual(replay!.initial);
    });
  }
});

// ------------------------------------------------------------------ plain create routes replayed, each in a small book of its own

describe.each(["memory", "postgres"] as const)("S2 create routes replayed (%s)", (mode) => {
  let restore: () => void;
  let w: World;
  let books: OpenBooks;
  beforeAll(async () => {
    restore = pinDate(TODAY);
    w = await createWorld(mode, "s2-create");
    books = await openBooks(w, "S2");
    await w.ok("PUT", `${w.base}/profile`, { identifiers: { gstNumber: GST_NUMBER, tin: TIN } });
  }, 300_000);
  afterAll(async () => { await w?.close(); restore?.(); });

  // NFR-1: a create carries a client key; the same request twice returns the first record and writes nothing more.
  it("replaying sales/invoices with the same client key returns the first invoice and makes no second record or entry", async () => {
    const body = { clientKey: "s2-replay-invoice", customerName: "Replay Customer", issueDate: "2026-08-03", reference: "S2-REPLAY", lines: [{ description: "One job", netPence: 10_000, gstTreatment: "standard" }] };
    const first = await w.call<{ id: string; serialNumber: number }>("POST", `${w.base}/sales/invoices`, body);
    const second = await w.call<{ id: string; serialNumber: number }>("POST", `${w.base}/sales/invoices`, body);
    expect(first.status).toBe(201);
    expect(second.status, second.text).toBeLessThan(300);
    expect(second.body.id, "the replay answers with the first invoice").toBe(first.body.id);
    const invoices = await w.ok<unknown[]>("GET", `${w.base}/sales/invoices`);
    const entries = (await w.ok<Array<{ sourceKind: string }>>("GET", `${w.base}/ledger/journal?sourceKind=sales_invoice`)).length;
    expect(invoices, "invoices after the same request twice").toHaveLength(1);
    expect(entries, "ledger entries after the same request twice").toBe(1);
  }, 120_000);

  it("two requests with the same client key at once make one invoice", async () => {
    const body = { clientKey: "s2-race-invoice", customerName: "Race Customer", issueDate: "2026-08-03", lines: [{ description: "One job", netPence: 5_000, gstTreatment: "standard" }] };
    const [one, two] = await Promise.all([w.call<{ id: string }>("POST", `${w.base}/sales/invoices`, body), w.call<{ id: string }>("POST", `${w.base}/sales/invoices`, body)]);
    expect(one.status, one.text).toBeLessThan(300);
    expect(two.status, two.text).toBeLessThan(300);
    expect(two.body.id).toBe(one.body.id);
    const raced = (await w.ok<Array<{ reference: string | null; customerName: string }>>("GET", `${w.base}/sales/invoices`)).filter((invoice) => invoice.customerName === "Race Customer");
    expect(raced).toHaveLength(1);
  }, 120_000);

  it("a client key is private to its business and refused when malformed", async () => {
    const bad = await w.call("POST", `${w.base}/sales/invoices`, { clientKey: "has a space/", customerName: "X", issueDate: "2026-08-03", lines: [{ description: "x", netPence: 100 }] });
    expect(bad.status).toBe(400);
  }, 120_000);

  it("replaying sales/takings with the same client key returns the first rows and makes no second row, movement or entry", async () => {
    const body = { clientKey: "s2-replay-takings", date: "2026-08-04", cashAccountId: books.cashAccountId, headingId: books.headings["Sales"], rows: [{ method: "cash", grossPence: 10_500, gstTreatment: "standard" }, { method: "card", grossPence: 2_100, gstTreatment: "standard" }] };
    const first = await w.call<Array<{ id: string }>>("POST", `${w.base}/sales/takings`, body);
    const second = await w.call<Array<{ id: string }>>("POST", `${w.base}/sales/takings`, body);
    expect(first.status, first.text).toBeLessThan(300);
    expect(second.status, second.text).toBeLessThan(300);
    expect(second.body.map((row) => row.id)).toEqual(first.body.map((row) => row.id));
    expect(await w.ok<unknown[]>("GET", `${w.base}/sales/takings`), "takings after the same request twice").toHaveLength(2);
    expect((await w.ok<unknown[]>("GET", `${w.base}/ledger/journal?sourceKind=takings`)), "ledger entries after the same request twice").toHaveLength(2);
  }, 120_000);

  it("replaying gst/corrections with the same client key returns the first correction and makes no second record or entry", async () => {
    const body = { clientKey: "s2-replay-correction", originalFrom: "2026-07-01", originalTo: "2026-09-30", description: "Input GST missed from the third quarter", gstEffectPence: -100, box: 7, date: "2026-10-12" };
    const first = await w.call<{ id: string }>("POST", `${w.base}/gst/corrections`, body);
    const second = await w.call<{ id: string }>("POST", `${w.base}/gst/corrections`, body);
    expect(first.status, first.text).toBe(201);
    expect(second.status, second.text).toBeLessThan(300);
    expect(second.body.id).toBe(first.body.id);
    expect(await w.ok<unknown[]>("GET", `${w.base}/gst/corrections`), "corrections after the same request twice").toHaveLength(1);
    expect(await w.ok<unknown[]>("GET", `${w.base}/ledger/journal?sourceKind=gst_correction`), "ledger entries after the same request twice").toHaveLength(1);
  }, 120_000);
});
