/**
 * Book E: a synthetic sole trader who is an employer, three monthly pay runs, entered only through route handlers.
 * Every name, identifier and amount here is invented. Statutory rates are NOT repeated here: the app's rule register
 * decides contributions and the default tax rate, so the tests compare to the run and payslip figures the routes give.
 */
import { expect } from "vitest";

import type { PayRun } from "../../src/modules/payroll/repository";
import { openBooks, type OpenBooks } from "./books";
import type { World } from "./harness";

export const MONTHS = ["2026-01", "2026-02", "2026-03"] as const;
export type Month = (typeof MONTHS)[number];
export const RUN_DATES: Record<Month, string> = { "2026-01": "2026-01-31", "2026-02": "2026-02-28", "2026-03": "2026-03-31" };
/** When the net pay leaves the bank, and when ITIS and contributions are paid, for each month. */
export const NET_PAY_DATES: Record<Month, string> = { "2026-01": "2026-02-03", "2026-02": "2026-03-03", "2026-03": "2026-04-03" };
export const AUTHORITY_DATES: Record<Month, string> = { "2026-01": "2026-02-13", "2026-02": "2026-03-13", "2026-03": "2026-04-13" };
export const SECOND_INSTALMENT_DATE = "2026-04-07";

export type StaffKey = "alice" | "bob" | "carol";
export interface Staff {
  key: StaffKey;
  fullName: string;
  tin: string;
  socialSecurityNumber: string;
  payBasis: "salary" | "hourly";
  monthlySalary?: string;
  hourlyRate?: string;
  /** The rate on the employee's own rate notice (an input of the book, not a statutory figure); none means the default. */
  noticePercent?: number;
}

export const STAFF: Staff[] = [
  { key: "alice", fullName: "Alice Example", tin: "TIN-E-1001", socialSecurityNumber: "SSN-E-2001", payBasis: "salary", monthlySalary: "3200.00", noticePercent: 20 },
  { key: "bob", fullName: "Bob Sample", tin: "TIN-E-1002", socialSecurityNumber: "SSN-E-2002", payBasis: "salary", monthlySalary: "1850.00" },
  { key: "carol", fullName: "Carol Monthly", tin: "TIN-E-1003", socialSecurityNumber: "SSN-E-2003", payBasis: "salary", monthlySalary: "2400.00", noticePercent: 18 },
];

/** What each person is paid in gross pence in each month, worked from the table, never from the app. */
export const GROSS_PENCE: Record<Month, Record<StaffKey, number>> = {
  "2026-01": { alice: 320000, bob: 185000, carol: 240000 }, // carol: her salary
  "2026-02": { alice: 320000, bob: 185000, carol: 228000 }, // carol: 120.00 unpaid leave taken off her salary
  "2026-03": { alice: 370000, bob: 185000, carol: 252000 }, // alice: salary plus a 500.00 bonus; carol: 120.00 overtime on top of her salary
};

/** The request line for each person and month: the salary, or an override when the month differs (bonus, leave, overtime). */
export function runLine(month: Month, staff: Staff, employeeId: string): { employeeId: string; grossPence?: number } {
  const salary = Math.round(Number(staff.monthlySalary) * 100);
  return GROSS_PENCE[month][staff.key] === salary ? { employeeId } : { employeeId, grossPence: GROSS_PENCE[month][staff.key] };
}

export const OWN_IDENTIFIERS = { tin: "TIN-OWN-9001", socialSecurityNumber: "SSN-OWN-9002", employerReference: "ER-OWN-9003" };

export const sumOf = (values: number[]): number => values.reduce((total, value) => total + value, 0);
export const penceText = (pence: number): string => `${pence < 0 ? "-" : ""}${Math.trunc(Math.abs(pence) / 100)}.${String(Math.abs(pence) % 100).padStart(2, "0")}`;
/** The share of an amount at a whole percent, rounded half up to the penny: the rate comes from the employee's own notice. */
export const percentOf = (pence: number, percent: number): number => Math.floor((pence * percent * 2 + 100) / 200);

export interface Closing { rows: Array<{ account: { key: string }; openingPence: number; movementPence: number; closingPence: number }> }
export const closing = (balance: Closing, key: string): number => balance.rows.find((row) => row.account.key === key)?.closingPence ?? 0;
export const PAYABLES = ["wages_payable", "itis_payable", "social_security_payable"] as const;

export interface OpenItemView { source: string; id: string; account: string; outstandingPence: number; reference: string }
export interface EmployeeView { id: string; fullName: string; tin: string | null; socialSecurityNumber: string | null; identifiersComplete: boolean }
export interface EntryView { id: string; sourceKind: string; sourceId: string; reversesEntryId: string | null; lines: Array<{ account: string; debitPence: number; creditPence: number }> }
export interface MovementView { id: string; narrative: string; amount: string; movementDate: string }
export interface PackView { id: string; kind: string; periodKey: string; version: number; status: string; sha256: string; payPence: number | null; payByDate: string | null; evidenceIds: string[]; figures: Array<{ key: string; value: string | number | null }>; ruleRows: Array<{ name: string; sourceUrl: string; readOn: string }> }

export interface EBook {
  books: OpenBooks;
  employeeIds: Record<StaffKey, string>;
  runs: Record<Month, PayRun>;
  trialBalanceBeforePayments: Closing;
  bankKey: string;
  paymentMovementIds: string[];
  /** The payments, in the order of `paymentMovementIds`, and the statement file that carried them. */
  paymentPlan: PaymentLine[];
  paymentCsv: string;
  /** Open items listed once the three runs were posted and before any payment. */
  openItemsBeforePayments: OpenItemView[];
}

export async function openBalance(w: World): Promise<Closing> {
  return w.ok<Closing>("GET", `${w.base}/ledger/trial-balance?to=2026-12-31`);
}

export async function ownIdentifiers(w: World): Promise<void> {
  await w.ok("PUT", `${w.base}/profile`, { identifiers: OWN_IDENTIFIERS });
}

export async function addEmployees(w: World): Promise<Record<StaffKey, string>> {
  const ids = {} as Record<StaffKey, string>;
  for (const staff of STAFF) {
    const body = {
      fullName: staff.fullName, tin: staff.tin, socialSecurityNumber: staff.socialSecurityNumber, payBasis: staff.payBasis,
      ...(staff.monthlySalary ? { monthlySalary: staff.monthlySalary } : {}), ...(staff.hourlyRate ? { hourlyRate: staff.hourlyRate } : {}),
      ...(staff.noticePercent ? { itisRatePercent: String(staff.noticePercent), itisNoticeDate: "2026-01-02" } : {}),
    };
    ids[staff.key] = (await w.ok<EmployeeView>("POST", `${w.base}/payroll/employees`, body)).id;
  }
  return ids;
}

/** A small draft run outside the three months of the book (April), for the replay and permission tests. */
export async function scratchRun(w: World, ids: Record<StaffKey, string>, payRunId: string): Promise<PayRun> {
  return w.ok<PayRun>("POST", `${w.base}/payroll/runs`, { payRunId, period: "2026-04", runDate: "2026-04-29", lines: [{ employeeId: ids.alice }, { employeeId: ids.bob }] });
}

/** Creates the draft run of a month through the route, with a client key so a replay is the same run. */
export async function createRun(w: World, month: Month, ids: Record<StaffKey, string>, payRunId?: string): Promise<PayRun> {
  const lines = STAFF.map((staff) => runLine(month, staff, ids[staff.key]));
  return w.ok<PayRun>("POST", `${w.base}/payroll/runs`, { ...(payRunId ? { payRunId } : {}), period: month, runDate: RUN_DATES[month], lines });
}

export async function postRun(w: World, runId: string): Promise<PayRun> {
  return w.ok<PayRun>("POST", `${w.base}/payroll/runs/${runId}/post`);
}

export interface PaymentLine { date: string; narrative: string; pence: number; source: string; itemId: string }

/** Every payment of the book: net pay (March in two instalments), ITIS and contributions of each month. */
export function paymentPlan(runs: Record<Month, PayRun>): PaymentLine[] {
  const lines: PaymentLine[] = [];
  for (const month of MONTHS) {
    const run = runs[month];
    if (month === "2026-03") {
      const first = Math.floor(run.netPence / 2);
      lines.push({ date: NET_PAY_DATES[month], narrative: `Net pay ${month} part 1`, pence: first, source: "net_pay", itemId: run.id });
      lines.push({ date: SECOND_INSTALMENT_DATE, narrative: `Net pay ${month} part 2`, pence: run.netPence - first, source: "net_pay", itemId: run.id });
    } else lines.push({ date: NET_PAY_DATES[month], narrative: `Net pay ${month}`, pence: run.netPence, source: "net_pay", itemId: run.id });
    lines.push({ date: AUTHORITY_DATES[month], narrative: `ITIS ${month}`, pence: run.itisPence, source: "itis_payment", itemId: month });
    lines.push({ date: AUTHORITY_DATES[month], narrative: `Contributions ${month}`, pence: run.primaryPence + run.secondaryPence, source: "contributions_payment", itemId: month });
  }
  return lines;
}

export const statementCsv = (plan: PaymentLine[]): string => `Date,Description,Amount\n${plan.map((line) => `${line.date},${line.narrative},-${penceText(line.pence)}`).join("\n")}\n`;

export async function listOpenItems(w: World): Promise<OpenItemView[]> {
  return w.ok<OpenItemView[]>("GET", `${w.base}/bank/open-items`);
}

export async function listMovements(w: World, yearId: string): Promise<MovementView[]> {
  return w.ok<MovementView[]>("GET", `${w.base}/movements?yearId=${yearId}`);
}

export async function allocatePayment(w: World, movementId: string, line: PaymentLine): Promise<unknown> {
  return w.ok("POST", `${w.base}/bank/allocations`, { movementId, parts: [{ source: line.source, itemId: line.itemId, amountPence: -line.pence }] });
}

/** Everything the replay tests compare: ledger entry ids per account, balances, and the lists the routes give. */
export async function snapshot(w: World, yearId: string, bankKey: string): Promise<unknown> {
  const accounts = ["expense.wages", "expense.employer_contributions", ...PAYABLES, bankKey];
  const entries: Record<string, string[]> = {};
  for (const account of accounts) {
    entries[account] = (await w.ok<EntryView[]>("GET", `${w.base}/ledger/entries?account=${encodeURIComponent(account)}`)).map((entry) => entry.id).sort();
  }
  const balance = await openBalance(w);
  const runs = (await w.ok<{ runs: PayRun[] }>("GET", `${w.base}/payroll/runs`)).runs;
  const employees = (await w.ok<{ employees: EmployeeView[] }>("GET", `${w.base}/payroll/employees`)).employees;
  const packs = (await w.ok<{ packs: PackView[] }>("GET", `${w.base}/filings/packs`)).packs;
  return {
    entries,
    balances: balance.rows.map((row) => [row.account.key, row.closingPence]).sort(),
    runs: runs.map((run) => [run.id, run.status, run.grossPence, run.netPence]).sort(),
    employees: employees.map((employee) => employee.id).sort(),
    openItems: (await listOpenItems(w)).map((item) => [item.source, item.id, item.outstandingPence]).sort(),
    packs: packs.map((pack) => [pack.id, pack.kind, pack.periodKey, pack.version, pack.status]).sort(),
    movements: (await listMovements(w, yearId)).map((movement) => movement.id).sort(),
  };
}

/**
 * The whole year of book E through routes: books, own and employee identifiers, three runs created and posted, the
 * bank statement lines that pay them, and the allocation of each line to its open item.
 */
export async function buildYear(w: World): Promise<EBook> {
  const books = await openBooks(w, "E");
  await ownIdentifiers(w);
  const employeeIds = await addEmployees(w);
  const runs = {} as Record<Month, PayRun>;
  for (const month of MONTHS) {
    const draft = await createRun(w, month, employeeIds);
    expect(draft.status).toBe("draft");
    runs[month] = await postRun(w, draft.id);
    expect(runs[month].status).toBe("posted");
  }
  const trialBalanceBeforePayments = await openBalance(w);
  const openItemsBeforePayments = await listOpenItems(w);

  const plan = paymentPlan(runs);
  const paymentCsv = statementCsv(plan);
  const imported = await w.ok<{ imported: number }>("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv: paymentCsv });
  expect(imported.imported).toBe(plan.length);
  const movements = await listMovements(w, books.yearId);
  const paymentMovementIds: string[] = [];
  for (const line of plan) {
    const movement = movements.find((candidate) => candidate.narrative === line.narrative);
    expect(movement, `statement line ${line.narrative} became a movement`).toBeDefined();
    paymentMovementIds.push(movement!.id);
    await allocatePayment(w, movement!.id, line);
    if (line.narrative.endsWith("part 1")) {
      const left = (await listOpenItems(w)).find((item) => item.source === "net_pay" && item.id === line.itemId);
      expect(left?.outstandingPence, "half of the March net pay is still owed after the first instalment").toBe(-(runs["2026-03"].netPence - line.pence));
    }
  }
  const balance = await openBalance(w);
  const bankKey = balance.rows.find((row) => row.account.key.startsWith("bank:"))?.account.key ?? "";
  return { books, employeeIds, runs, trialBalanceBeforePayments, bankKey, paymentMovementIds, paymentPlan: plan, paymentCsv, openItemsBeforePayments };
}
