/** Helpers of the C1 book: document upload, the repeat-an-action recorder, snapshots of state and trial-balance arithmetic. Routes only. */
import type { CallResult, World } from "./harness";

// ---------------------------------------------------------------- documents

/** A tiny but structurally valid PDF whose bytes are unique per label (the same bytes are a duplicate upload). */
export function pdfFile(name: string, label: string): File {
  return new File([new TextEncoder().encode(`%PDF-1.4\n% ${label}\n%%EOF\n`)], name, { type: "application/pdf" });
}

export function uploadForm(name: string, label: string): FormData {
  const form = new FormData();
  form.set("file", pdfFile(name, label));
  return form;
}

// ---------------------------------------------------------------- money text

export const pounds = (pence: number): string => `${pence < 0 ? "-" : ""}${Math.trunc(Math.abs(pence) / 100)}.${String(Math.abs(pence) % 100).padStart(2, "0")}`;

/** "43795.50" or "-12.05" as integer pence, with string arithmetic only. */
export function penceOfText(text: string): number {
  const match = /^(-?)(\d+)\.(\d{2})$/.exec(text.trim());
  if (!match) throw new Error(`Not a money amount: ${text}`);
  return (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 100 + Number(match[3]));
}

/** RFC 4180 rows (quotes, doubled quotes, CRLF) as the packs write them. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') { cell += '"'; index += 1; } else if (char === '"') quoted = false; else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

// ---------------------------------------------------------------- trial balance arithmetic (from the rows, not from app helpers)

export interface TbRow { account: { key: string; type: string; reportLine: string; name: string }; openingPence: number; movementPence: number; closingPence: number }

export async function readTrialBalance(w: World, from: string | null, to: string): Promise<TbRow[]> {
  const query = `${from ? `from=${from}&` : ""}to=${to}`;
  return (await w.ok<{ rows: TbRow[] }>("GET", `${w.base}/ledger/trial-balance?${query}`)).rows;
}

const total = (rows: TbRow[], keep: (row: TbRow) => boolean, field: "openingPence" | "movementPence" | "closingPence") => rows.filter(keep).reduce((sum, row) => sum + row[field], 0);
const isType = (...types: string[]) => (row: TbRow) => types.includes(row.account.type);
const isAssetRow = (row: TbRow) => row.account.type === "asset" || row.account.key.startsWith("bank:");

export interface TbFigures {
  incomePence: number;
  costOfSalesPence: number;
  expensesPence: number;
  profitPence: number;
  assetsPence: number;
  liabilitiesPence: number;
  netAssetsPence: number;
  equityAccountsPence: number;
  profitToDatePence: number;
  totalEquityPence: number;
}

/** Profit and loss from the movement of the range; the balance sheet from the closing balances (debit positive in the ledger). */
export function figuresFromTrialBalance(rows: TbRow[]): TbFigures {
  const incomePence = -total(rows, isType("income"), "movementPence");
  const costOfSalesPence = total(rows, isType("cost_of_sales"), "movementPence");
  const expensesPence = total(rows, isType("expense"), "movementPence");
  const assetsPence = total(rows, isAssetRow, "closingPence");
  const liabilitiesPence = -total(rows, isType("liability"), "closingPence");
  const equityAccountsPence = -total(rows, isType("equity"), "closingPence");
  const profitToDatePence = -total(rows, isType("income", "cost_of_sales", "expense"), "closingPence");
  return {
    incomePence, costOfSalesPence, expensesPence,
    profitPence: incomePence - costOfSalesPence - expensesPence,
    assetsPence, liabilitiesPence, netAssetsPence: assetsPence - liabilitiesPence,
    equityAccountsPence, profitToDatePence, totalEquityPence: equityAccountsPence + profitToDatePence,
  };
}

export const closingOf = (rows: TbRow[], key: string): number => rows.find((row) => row.account.key === key)?.closingPence ?? 0;

// ---------------------------------------------------------------- state snapshots

interface Listed { id: string }
const ids = (list: Listed[]) => list.map((item) => item.id).sort();

/**
 * Everything a repeated action must leave alone: every ledger entry (id and version), the trial balance, the documents,
 * the invoices behind them, the movements, the statement periods, the packs, the financial years and the year-end screen.
 */
export async function snapshotOf(w: World, yearIds: string[]): Promise<unknown> {
  const journal = await w.ok<Array<{ id: string; version: number; postingKey: string }>>("GET", `${w.base}/ledger/journal`);
  const documents = (await w.ok<{ documents: Array<{ id: string; status: string; invoiceId: string | null }> }>("GET", `${w.base}/documents`)).documents;
  const invoices: unknown[] = [];
  for (const document of documents) {
    if (document.invoiceId) {
      const review = await w.ok<{ invoice: { reviewState: string; total: string; updatedAt: string }; coding: unknown[]; payment: unknown }>("GET", `/api/invoices/${document.invoiceId}/review`);
      invoices.push({ id: document.invoiceId, state: review.invoice.reviewState, total: review.invoice.total, coding: review.coding, payment: review.payment });
    }
  }
  const movements: unknown[] = [];
  for (const yearId of yearIds) movements.push(...(await w.ok<Array<{ id: string; headingId: string | null; amount: string; movementDate: string; origin: string }>>("GET", `${w.base}/movements?yearId=${yearId}`)).map((movement) => ({ id: movement.id, headingId: movement.headingId, amount: movement.amount, date: movement.movementDate, origin: movement.origin })));
  const screens: unknown[] = [];
  for (const yearId of yearIds) {
    const screen = await w.ok<{ checks: Array<{ key: string; status: string }>; stock: unknown; snapshot: { sha256: string; valid: boolean } | null }>("GET", `${w.base}/year-end/${yearId}`);
    screens.push({ yearId, checks: screen.checks.map((check) => `${check.key}:${check.status}`), stock: screen.stock, snapshot: screen.snapshot && { sha256: screen.snapshot.sha256, valid: screen.snapshot.valid } });
  }
  return {
    journal: journal.map((entry) => `${entry.id}:${entry.version}`).sort(),
    trialBalance: (await readTrialBalance(w, null, "2027-12-31")).map((row) => [row.account.key, row.movementPence, row.closingPence]),
    documents: documents.map((document) => [document.id, document.status, document.invoiceId]),
    invoices,
    movements,
    periods: (await w.ok<Array<{ period: { id: string; status: string; openingPence: number | null; closingPence: number | null }; movementsPence: number }>>("GET", `${w.base}/bank/periods`)).map((row) => [row.period.id, row.period.status, row.period.openingPence, row.period.closingPence, row.movementsPence]),
    packs: (await w.ok<{ packs: Array<{ id: string; kind: string; periodKey: string; version: number; status: string }> }>("GET", `${w.base}/filings/packs`)).packs.map((pack) => [pack.id, pack.kind, pack.periodKey, pack.version, pack.status]).sort(),
    years: ids(await w.ok<Listed[]>("GET", `${w.base}/financial-years`)),
    screens,
  };
}

// ---------------------------------------------------------------- the repeat recorder

export interface Repeat {
  name: string;
  firstStatus: number;
  secondStatus: number;
  before: unknown;
  after: unknown;
}

export interface Recorder {
  repeats: Repeat[];
  /** Runs `action`, snapshots, runs it again, snapshots, records both and returns the FIRST answer. */
  again<T>(name: string, action: () => Promise<CallResult<T>>): Promise<CallResult<T>>;
}

export function recorder(w: World, yearIds: () => string[]): Recorder {
  const repeats: Repeat[] = [];
  return {
    repeats,
    async again<T>(name: string, action: () => Promise<CallResult<T>>) {
      const first = await action();
      const before = await snapshotOf(w, yearIds());
      const second = await action();
      const after = await snapshotOf(w, yearIds());
      repeats.push({ name, firstStatus: first.status, secondStatus: second.status, before, after });
      return first;
    },
  };
}
