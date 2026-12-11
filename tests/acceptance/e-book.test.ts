/**
 * Acceptance book E: a synthetic sole trader who is an employer, three monthly pay runs (2026-01 to 2026-03), entered only
 * through the real route handlers, in both persistence modes. The tests run in order and share one world per mode: the first
 * one builds the year, the others read it or replay actions against it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { PayRun } from "../../src/modules/payroll/repository";
import { expectRulesSourced } from "./books";
import {
  GROSS_PENCE, MONTHS, PAYABLES, STAFF, buildYear, closing, listOpenItems, openBalance, penceText, percentOf, postRun, scratchRun, snapshot, sumOf,
  type EBook, type EmployeeView, type EntryView, type Month, type OpenItemView, type PackView,
} from "./e-flows";
import { createWorld, pinDate, type AcceptanceMode, type World } from "./harness";

const MODES: AcceptanceMode[] = ["memory", "postgres"];
const TIMEOUT = 240_000;
const pence = (text: string): number => Math.round(Number(text) * 100);
const figure = (pack: PackView, key: string) => pack.figures.find((candidate) => candidate.key === key)?.value;
const STAFF_NAMES = STAFF.map((staff) => staff.fullName);

describe.each(MODES)("book E, an employer with three pay runs (%s)", (mode) => {
  let w: World;
  let restore: () => void;
  let book: EBook | undefined;
  const need = (): EBook => { if (!book) throw new Error("The year was not built: see the first test of this file."); return book; };

  const runTotals = (month: Month) => {
    const run = need().runs[month];
    return { run, gross: run.grossPence, itis: run.itisPence, primary: run.primaryPence, secondary: run.secondaryPence, net: run.netPence };
  };
  const snap = () => snapshot(w, need().books.yearId, need().bankKey);
  const buildPack = async (month: Month) => (await w.ok<{ pack: PackView }>("POST", `${w.base}/filings/packs`, { kind: "employer_return", periodKey: month })).pack;
  const entriesOf = (account: string) => w.ok<EntryView[]>("GET", `${w.base}/ledger/entries?account=${encodeURIComponent(account)}`);
  const employeesNow = async () => (await w.ok<{ employees: EmployeeView[] }>("GET", `${w.base}/payroll/employees`)).employees;
  const packView = (id: string) => w.ok<{ pack: PackView; obligation: { status: string; filedOn: string | null; filedReference: string | null } | null }>("GET", `${w.base}/filings/packs/${id}`);

  beforeAll(async () => {
    restore = pinDate("2026-04-20T10:00:00Z");
    w = await createWorld(mode, "e");
  }, TIMEOUT);
  afterAll(async () => {
    await w?.close();
    restore?.();
  }, TIMEOUT);

  it("E year through routes only: employees, three pay runs, bank payments allocated to the open items", async () => {
    book = await buildYear(w);
    const employees = await employeesNow();
    expect(employees.map((employee) => employee.fullName).sort()).toEqual([...STAFF_NAMES].sort());
    expect(employees.every((employee) => employee.identifiersComplete)).toBe(true);
    expect(employees.some((employee) => employee.tin?.includes("TIN-E")), "the list masks identifiers").toBe(false);
    for (const month of MONTHS) expect(book.runs[month].lines).toHaveLength(STAFF.length);

    // Every bank line is fully matched to its item, and nothing is left open.
    for (const [index, movementId] of book.paymentMovementIds.entries()) {
      const parts = await w.ok<Array<{ source: string; itemId: string; amountPence: number }>>("GET", `${w.base}/bank/allocations?movementId=${movementId}`);
      const line = book.paymentPlan[index];
      expect(parts.map((part) => [part.source, part.itemId])).toEqual([[line.source, line.itemId]]);
      expect(sumOf(parts.map((part) => Math.abs(part.amountPence))), line.narrative).toBe(line.pence);
    }
    expect(await listOpenItems(w)).toEqual([]);
  }, TIMEOUT);

  it("bank/open-items lists net pay per run and ITIS and contributions per month while they are owed", async () => {
    const before = need().openItemsBeforePayments;
    expect(before.filter((item) => item.source === "net_pay").map((item) => item.id).sort()).toEqual(MONTHS.map((month) => need().runs[month].id).sort());
    expect(before.filter((item) => item.source === "itis_payment").map((item) => item.id).sort()).toEqual([...MONTHS]);
    expect(before.filter((item) => item.source === "contributions_payment").map((item) => item.id).sort()).toEqual([...MONTHS]);
    for (const month of MONTHS) {
      const run = need().runs[month];
      const outstanding = (source: string, id: string) => before.find((item) => item.source === source && item.id === id)?.outstandingPence;
      expect(outstanding("net_pay", run.id)).toBe(-run.netPence);
      expect(outstanding("itis_payment", month)).toBe(-run.itisPence);
      expect(outstanding("contributions_payment", month)).toBe(-(run.primaryPence + run.secondaryPence));
    }
  }, TIMEOUT);

  it("wages_payable, itis_payable and social_security_payable are 0 after the matched payments", async () => {
    const b = need();
    const runs = MONTHS.map((month) => b.runs[month]);
    // The check has teeth: the three runs left exactly these balances owed before any payment.
    const owed: Record<(typeof PAYABLES)[number], number> = {
      wages_payable: -sumOf(runs.map((run) => run.netPence)),
      itis_payable: -sumOf(runs.map((run) => run.itisPence)),
      social_security_payable: -sumOf(runs.map((run) => run.primaryPence + run.secondaryPence)),
    };
    for (const key of PAYABLES) {
      expect(owed[key], `${key} was owed before the payments`).toBeLessThan(0);
      expect(closing(b.trialBalanceBeforePayments, key), `${key} before the payments`).toBe(owed[key]);
    }
    const after = await openBalance(w);
    for (const key of PAYABLES) {
      expect(closing(after, key), `${key} closing balance`).toBe(0);
      const entries = await entriesOf(key);
      expect(entries.length, `${key} has run and payment entries`).toBeGreaterThanOrEqual(4);
      expect(sumOf(entries.flatMap((entry) => entry.lines).filter((line) => line.account === key).map((line) => line.debitPence - line.creditPence)), `${key} entries net`).toBe(0);
    }
  }, TIMEOUT);

  it("the books agree with the runs and with the input table", async () => {
    const b = need();
    const balance = await openBalance(w);
    const runs = MONTHS.map((month) => b.runs[month]);
    const tableGross = sumOf(MONTHS.flatMap((month) => Object.values(GROSS_PENCE[month])));
    expect(sumOf(runs.map((run) => run.grossPence)), "runs against the input table").toBe(tableGross);
    expect(closing(balance, "expense.wages")).toBe(tableGross);
    expect(closing(balance, "expense.employer_contributions")).toBe(sumOf(runs.map((run) => run.secondaryPence)));
    expect(closing(balance, b.bankKey), "the bank paid net pay, ITIS and both contributions").toBe(-sumOf(runs.map((run) => run.netPence + run.itisPence + run.primaryPence + run.secondaryPence)));
    for (const run of runs) {
      expect(run.netPence).toBe(run.grossPence - run.itisPence - run.primaryPence);
      for (const line of run.lines) expect(line.netPence).toBe(line.grossPence - line.itisPence - line.primaryPence);
    }
  }, TIMEOUT);

  it.each(MONTHS)("the employer return of %s equals the pay run", async (month) => {
    const { run, gross, itis, primary, secondary } = runTotals(month);
    const { rows } = await w.ok<{ rows: Array<Record<string, string>> }>("GET", `${w.base}/payroll/employer-return?month=${month}`);
    const total = (field: string) => sumOf(rows.map((row) => pence(row[field])));
    expect(rows).toHaveLength(new Set(run.lines.map((line) => line.employeeId)).size);
    expect(rows).toHaveLength(STAFF.length);
    expect(total("Gross taxable pay this month")).toBe(gross);
    expect(gross, "the input table of gross pay").toBe(sumOf(Object.values(GROSS_PENCE[month])));
    expect(total("Tax deducted")).toBe(itis);
    expect(total("Employee primary contributions")).toBe(primary);
    expect(total("Employer secondary contributions")).toBe(secondary);
    expect(total("Social Security pay this month"), "pay the contributions are worked on").toBe(sumOf(run.lines.map((line) => line.socialSecurityPayPence)));
    for (const staff of STAFF) {
      const row = rows.find((candidate) => candidate["Name"] === staff.fullName)!;
      const line = run.lines.find((candidate) => candidate.employeeId === need().employeeIds[staff.key])!;
      expect(pence(row["Gross taxable pay this month"]), `${staff.fullName} gross`).toBe(GROSS_PENCE[month][staff.key]);
      expect(pence(row["Gross taxable pay this month"])).toBe(line.grossPence);
      expect(pence(row["Tax deducted"])).toBe(line.itisPence);
      expect(pence(row["Employee primary contributions"])).toBe(line.primaryPence);
      expect(pence(row["Employer secondary contributions"])).toBe(line.secondaryPence);
      expect(row["Tax Identification Number (TIN)"], "the owner sees identifiers in full").toBe(staff.tin);
      expect(row["Social Security number (SSN)"]).toBe(staff.socialSecurityNumber);
      if (staff.noticePercent) {
        // A rate on the employee's own notice is an input of the book, so the tax can be recomputed here.
        expect(line.itisPence).toBe(percentOf(GROSS_PENCE[month][staff.key], staff.noticePercent));
        expect(row["Effective rate %"]).toBe(`${staff.noticePercent}.00`);
      }
    }
  }, TIMEOUT);

  it("an employer return for a month with no posted run has no rows", async () => {
    const { rows } = await w.ok<{ rows: unknown[] }>("GET", `${w.base}/payroll/employer-return?month=2026-12`);
    expect(rows).toEqual([]);
  }, TIMEOUT);

  it.each(MONTHS)("the employer_return pack of %s equals the pay run and lists sourced rule rows", async (month) => {
    const { run, gross, itis, primary, secondary } = runTotals(month);
    const built = await buildPack(month);
    const { pack } = await packView(built.id);
    expect(pack.kind).toBe("employer_return");
    expect(pack.status).toBe("draft");
    expect(figure(pack, "period")).toBe(month);
    expect(figure(pack, "employees")).toBe(STAFF.length);
    expect(figure(pack, "total_gross")).toBe(gross);
    expect(gross).toBe(sumOf(Object.values(GROSS_PENCE[month])));
    expect(figure(pack, "total_tax")).toBe(itis);
    expect(figure(pack, "total_employee_contributions")).toBe(primary);
    expect(figure(pack, "total_employer_contributions")).toBe(secondary);
    expect(figure(pack, "identifiers")).toBe("shown");
    expect(pack.evidenceIds).toEqual([run.id]);
    expect(pack.payPence).toBe(itis + primary + secondary);
    expect(pack.payByDate).toBe(pack.figures.find((candidate) => candidate.key === "due_date")?.value);
    expectRulesSourced(pack.ruleRows as never, ["employer.return_due_days"]);
    // The stored figures never carry an identifier in full.
    for (const staff of STAFF) expect(JSON.stringify(pack.figures)).not.toContain(staff.tin);

    const csv = await w.call("GET", `${w.base}/filings/packs/${pack.id}/download?format=csv`);
    expect(csv.status).toBe(200);
    const [header, ...records] = csv.text.trim().split("\n").map((line) => line.split(","));
    const column = header.indexOf("Gross taxable pay this month");
    expect(records).toHaveLength(STAFF.length);
    expect(sumOf(records.map((record) => pence(record[column])))).toBe(gross);
    const pdf = await w.call("GET", `${w.base}/filings/packs/${pack.id}/download?format=pdf`);
    expect(pdf.status).toBe(200);
    expect(new TextDecoder().decode(pdf.bytes.slice(0, 4))).toBe("%PDF");
  }, TIMEOUT);

  it("every payslip of every run downloads as a PDF", async () => {
    for (const month of MONTHS) {
      for (const staff of STAFF) {
        const answer = await w.call("GET", `${w.base}/payroll/runs/${need().runs[month].id}/payslips/${need().employeeIds[staff.key]}`);
        expect(answer.status, `${staff.fullName} ${month}`).toBe(200);
        expect(answer.headers.get("content-type")).toBe("application/pdf");
        expect(new TextDecoder().decode(answer.bytes.slice(0, 4))).toBe("%PDF");
      }
    }
  }, TIMEOUT);

  it("permissions of identifiers: a viewer gets 403 on the identifiers route and on every write route, the owner gets 200", async () => {
    const b = need();
    const alice = b.employeeIds.alice;
    const viewer = (await w.addPerson("viewer")).identity;
    const draft = await scratchRun(w, b.employeeIds, "e-permission-draft");
    const draftId = draft.id;
    const csv = "employee,gross,itis,primary,secondary,net\nAlice Example,100.00,20.00,6.00,6.50,74.00\n";
    const pack = await buildPack("2026-02");
    const before = await snap();

    const owner = await w.call<{ tin: string; socialSecurityNumber: string }>("POST", `${w.base}/payroll/employees/${alice}/identifiers`);
    expect(owner.status).toBe(200);
    expect(owner.body).toEqual({ tin: STAFF[0].tin, socialSecurityNumber: STAFF[0].socialSecurityNumber });
    const anonymous = await w.call("POST", `${w.base}/payroll/employees/${alice}/identifiers`, undefined, { as: null });
    expect(anonymous.status).toBe(401);

    const bob = STAFF[1];
    const attempts: Array<[string, string, string, unknown?]> = [
      ["POST", "employees identifiers", `${w.base}/payroll/employees/${alice}/identifiers`],
      ["POST", "employees", `${w.base}/payroll/employees`, { fullName: "Viewer Added", payBasis: "salary", monthlySalary: "1.00" }],
      ["PATCH", "employees/:id", `${w.base}/payroll/employees/${b.employeeIds.bob}`, { fullName: bob.fullName, payBasis: "salary", monthlySalary: "999.00" }],
      ["POST", "runs", `${w.base}/payroll/runs`, { period: "2026-08", runDate: "2026-08-31", lines: [{ employeeId: alice }] }],
      ["POST", "runs/:id/post", `${w.base}/payroll/runs/${draftId}/post`],
      ["POST", "runs/:id/void", `${w.base}/payroll/runs/${draftId}/void`],
      ["POST", "imports", `${w.base}/payroll/imports`, { period: "2026-09", runDate: "2026-09-30", csv }],
      ["GET", "employer-return", `${w.base}/payroll/employer-return?month=2026-01`],
      ["GET", "payslip", `${w.base}/payroll/runs/${b.runs["2026-01"].id}/payslips/${alice}`],
      ["POST", "statement-imports", `${w.base}/statement-imports`, { accountId: b.books.bankAccountId, csv: "Date,Description,Amount\n2026-04-01,Viewer line,-1.00\n" }],
      ["POST", "bank/allocations", `${w.base}/bank/allocations`, { movementId: b.paymentMovementIds[0], parts: [{ source: "net_pay", itemId: b.runs["2026-01"].id, amountPence: -1 }] }],
      ["POST", "filings/packs", `${w.base}/filings/packs`, { kind: "employer_return", periodKey: "2026-01" }],
      ["POST", "filings/packs/:id/approve", `${w.base}/filings/packs/${pack.id}/approve`],
      ["POST", "filings/packs/:id/filed", `${w.base}/filings/packs/${pack.id}/filed`, { filedOn: "2026-03-10" }],
      ["PUT", "profile identifiers", `${w.base}/profile`, { identifiers: { tin: "TIN-VIEWER-1" } }],
      ["GET", "pack download (identifiers in full)", `${w.base}/filings/packs/${pack.id}/download?format=csv`],
    ];
    for (const [method, name, path, body] of attempts) {
      const answer = await w.call(method as "GET", path, body, { as: viewer });
      expect(answer.status, `viewer ${method} ${name}`).toBe(403);
      for (const staff of STAFF) expect(answer.text, `${name} answer shows no identifier`).not.toContain(staff.tin);
    }
    expect(await snap(), "the viewer's attempts changed nothing").toEqual(before);
    expect((await w.ok<PayRun>("POST", `${w.base}/payroll/runs/${draftId}/void`)).status, "the owner can still void the draft").toBe("void");
  }, TIMEOUT);

  // ------------------------------------------------------------------ idempotency (NFR-1)

  it("replaying POST payroll/runs with the same payRunId creates no second record", async () => {
    const b = need();
    const first = await scratchRun(w, b.employeeIds, "e-replay-key");
    const afterFirst = await snap();
    const second = await scratchRun(w, b.employeeIds, "e-replay-key");
    expect(second.id).toBe(first.id);
    expect({ gross: second.grossPence, itis: second.itisPence, net: second.netPence }).toEqual({ gross: first.grossPence, itis: first.itisPence, net: first.netPence });
    expect(await snap()).toEqual(afterFirst);
    await w.ok("POST", `${w.base}/payroll/runs/${first.id}/void`);
  }, TIMEOUT);

  it("replaying PATCH payroll/employees/:id changes nothing further", async () => {
    const body = { fullName: STAFF[1].fullName, payBasis: "salary", monthlySalary: STAFF[1].monthlySalary };
    const path = `${w.base}/payroll/employees/${need().employeeIds.bob}`;
    const first = await w.ok<EmployeeView>("PATCH", path, body);
    const afterFirst = await snap();
    const second = await w.ok<EmployeeView>("PATCH", path, body);
    expect(second).toEqual(first);
    expect(await snap()).toEqual(afterFirst);
    expect(first.identifiersComplete, "identifiers survive a patch that does not send them").toBe(true);
  }, TIMEOUT);

  it("posting a run twice leaves one entry", async () => {
    const b = need();
    const draft = await scratchRun(w, b.employeeIds, "e-post-twice");
    const first = await postRun(w, draft.id);
    const afterFirst = await snap();
    const second = await postRun(w, draft.id);
    expect(second.status).toBe("posted");
    expect(second.postedAt).toBe(first.postedAt);
    expect(await snap()).toEqual(afterFirst);
    const wagesEntries = (await entriesOf("wages_payable")).filter((entry) => entry.sourceKind === "pay_run" && entry.sourceId === draft.id);
    expect(wagesEntries).toHaveLength(1);
    await w.ok("POST", `${w.base}/payroll/runs/${draft.id}/void`);
  }, TIMEOUT);

  it("voiding a run twice leaves one reversal and the payables at 0", async () => {
    const b = need();
    const draft = await scratchRun(w, b.employeeIds, "e-void-twice");
    await postRun(w, draft.id);
    expect(closing(await openBalance(w), "wages_payable"), "the posted run owes net pay").toBeLessThan(0);
    const first = await w.ok<PayRun>("POST", `${w.base}/payroll/runs/${draft.id}/void`);
    expect(first.status).toBe("void");
    const afterFirst = await snap();
    const second = await w.call("POST", `${w.base}/payroll/runs/${draft.id}/void`);
    expect(second.status).toBeLessThan(300);
    expect(await snap()).toEqual(afterFirst);
    const entries = (await entriesOf("wages_payable")).filter((entry) => entry.sourceKind === "pay_run" && entry.sourceId === draft.id);
    expect(entries.map((entry) => entry.reversesEntryId === null)).toEqual(expect.arrayContaining([true, false]));
    expect(entries).toHaveLength(2);
    const balance = await openBalance(w);
    for (const key of PAYABLES) expect(closing(balance, key), `${key} back to 0`).toBe(0);
    // A voided run cannot be posted again, and trying changes nothing.
    const again = await w.call("POST", `${w.base}/payroll/runs/${draft.id}/post`);
    expect(again.status).toBe(409);
    expect(await snap()).toEqual(afterFirst);
    const { rows } = await w.ok<{ rows: unknown[] }>("GET", `${w.base}/payroll/employer-return?month=2026-04`);
    expect(rows, "the voided run is not on the April return").toEqual([]);
  }, TIMEOUT);

  it("importing the same payroll summary twice makes one run", async () => {
    const csv = "employee,gross,itis,primary,secondary,net\nAlice Example,100.00,20.00,6.00,6.50,74.00\nBob Sample,100.00,22.00,6.00,6.50,72.00\n";
    const body = { period: "2026-04", runDate: "2026-04-15", csv };
    const first = await w.ok<PayRun>("POST", `${w.base}/payroll/imports`, body);
    expect(first.status).toBe("posted");
    expect(first.source).toBe("imported");
    expect(closing(await openBalance(w), "itis_payable"), "the imported run owes ITIS").toBe(-4200);
    const afterFirst = await snap();
    const second = await w.ok<PayRun>("POST", `${w.base}/payroll/imports`, body);
    expect(second.id).toBe(first.id);
    expect(await snap()).toEqual(afterFirst);
    const april = (await w.ok<{ runs: PayRun[] }>("GET", `${w.base}/payroll/runs?period=2026-04`)).runs.filter((run) => run.source === "imported" && run.status !== "void");
    expect(april).toHaveLength(1);
    await w.ok("POST", `${w.base}/payroll/runs/${first.id}/void`);
    const balance = await openBalance(w);
    for (const key of PAYABLES) expect(closing(balance, key), `${key} back to 0`).toBe(0);
  }, TIMEOUT);

  it("importing the same statement CSV twice adds no movement, allocation or entry", async () => {
    const b = need();
    const before = await snap();
    const lines = (await w.ok<Array<{ id: string; amount: string }>>("GET", `${w.base}/movements?yearId=${b.books.yearId}`)).length;
    // The very file that paid the three months, as the bank would send it again.
    const first = await w.ok<{ imported: number; fileAlreadyImported: boolean }>("POST", `${w.base}/statement-imports`, { accountId: b.books.bankAccountId, csv: b.paymentCsv });
    expect(first.imported).toBe(0);
    expect(first.fileAlreadyImported).toBe(true);
    const second = await w.ok<{ imported: number }>("POST", `${w.base}/statement-imports`, { accountId: b.books.bankAccountId, csv: b.paymentCsv });
    expect(second.imported).toBe(0);
    expect(await snap()).toEqual(before);
    expect((await w.ok<unknown[]>("GET", `${w.base}/movements?yearId=${b.books.yearId}`)).length).toBe(lines);
  }, TIMEOUT);

  it("allocating the same payments twice adds no allocation, entry or open item", async () => {
    const b = need();
    const before = await snap();
    const allocations = async () => Promise.all(b.paymentMovementIds.map((movementId) => w.ok("GET", `${w.base}/bank/allocations?movementId=${movementId}`)));
    const known = await allocations();
    for (const [index, movementId] of b.paymentMovementIds.entries()) {
      const line = b.paymentPlan[index];
      const first = await w.ok("POST", `${w.base}/bank/allocations`, { movementId, parts: [{ source: line.source, itemId: line.itemId, amountPence: -line.pence }] });
      const second = await w.ok("POST", `${w.base}/bank/allocations`, { movementId, parts: [{ source: line.source, itemId: line.itemId, amountPence: -line.pence }] });
      expect(second).toEqual(first);
    }
    expect(await allocations()).toEqual(known);
    expect(await snap()).toEqual(before);
    const items = await listOpenItems(w);
    expect(items as OpenItemView[]).toEqual([]);
  }, TIMEOUT);

  it("building the employer_return pack twice gives the same pack", async () => {
    const first = await buildPack("2026-02");
    const afterFirst = await snap();
    const second = await buildPack("2026-02");
    expect(second.id).toBe(first.id);
    expect(second.version).toBe(1);
    expect(second.sha256).toBe(first.sha256);
    expect(await snap()).toEqual(afterFirst);
    const mine = (await w.ok<{ packs: PackView[] }>("GET", `${w.base}/filings/packs?kind=employer_return`)).packs.filter((pack) => pack.periodKey === "2026-02");
    expect(mine).toHaveLength(1);
  }, TIMEOUT);

  it("approving a pack twice changes nothing, and building after approval makes no new version", async () => {
    const pack = await buildPack("2026-01");
    const first = await w.ok<{ pack: PackView }>("POST", `${w.base}/filings/packs/${pack.id}/approve`);
    expect(first.pack.status).toBe("approved");
    const afterFirst = await snap();
    const viewFirst = await packView(pack.id);
    const second = await w.call<{ pack: PackView }>("POST", `${w.base}/filings/packs/${pack.id}/approve`);
    expect(second.status).toBeLessThan(300);
    expect(await snap()).toEqual(afterFirst);
    expect(await packView(pack.id)).toEqual(viewFirst);
    expect(viewFirst.obligation?.status).toBe("approved");
    const rebuilt = await buildPack("2026-01");
    expect(rebuilt.id).toBe(pack.id);
    expect(rebuilt.status).toBe("approved");
    expect(await snap()).toEqual(afterFirst);
  }, TIMEOUT);

  it("marking a pack filed twice changes nothing", async () => {
    const pack = await buildPack("2026-01");
    const body = { filedOn: "2026-02-10", reference: "REF-E-0001" };
    await w.ok("POST", `${w.base}/filings/packs/${pack.id}/filed`, body);
    const afterFirst = await snap();
    const viewFirst = await packView(pack.id);
    expect(viewFirst.obligation).toMatchObject({ status: "filed", filedOn: "2026-02-10", filedReference: "REF-E-0001" });
    const second = await w.call("POST", `${w.base}/filings/packs/${pack.id}/filed`, body);
    expect([200, 409]).toContain(second.status);
    expect(await snap()).toEqual(afterFirst);
    expect(await packView(pack.id)).toEqual(viewFirst);
  }, TIMEOUT);

  // A create without a client key is a new record by design (two people may share a name; a second run for a month is allowed).
  // What must hold is that nothing reaches the books until a run is posted, and that a key makes the replay safe (see above).
  it("replaying POST payroll/employees without a key adds a draft record only: no ledger entry, no pay", async () => {
    const entriesBefore = (await entriesOf("wages_payable")).length;
    const body = { fullName: "Dina Replay", tin: "TIN-E-1004", socialSecurityNumber: "SSN-E-2004", payBasis: "salary", monthlySalary: "1500.00" };
    await w.ok("POST", `${w.base}/payroll/employees`, body);
    await w.ok("POST", `${w.base}/payroll/employees`, body);
    expect((await entriesOf("wages_payable")).length).toBe(entriesBefore);
  }, TIMEOUT);

  it("replaying POST payroll/runs without a key adds a draft run only: nothing is posted to the books", async () => {
    const entriesBefore = (await entriesOf("wages_payable")).length;
    const body = { period: "2026-05", runDate: "2026-05-29", lines: [{ employeeId: need().employeeIds.alice }, { employeeId: need().employeeIds.bob }] };
    const first = await w.ok<{ id: string; status: string }>("POST", `${w.base}/payroll/runs`, body);
    const second = await w.ok<{ id: string; status: string }>("POST", `${w.base}/payroll/runs`, body);
    expect([first.status, second.status]).toEqual(["draft", "draft"]);
    expect((await entriesOf("wages_payable")).length).toBe(entriesBefore);
    await w.ok("POST", `${w.base}/payroll/runs/${first.id}/void`);
    await w.ok("POST", `${w.base}/payroll/runs/${second.id}/void`);
  }, TIMEOUT);

  // NFR-1: a create carries a client key; the same request twice returns the first record and writes nothing more.
  it("replaying POST payroll/employees with the same client key returns the first employee and creates no second record", async () => {
    const body = { clientKey: "e-replay-employee", fullName: "Dina Strict", tin: "TIN-E-1006", socialSecurityNumber: "SSN-E-2006", payBasis: "salary", monthlySalary: "1500.00" };
    const first = await w.ok<EmployeeView>("POST", `${w.base}/payroll/employees`, body);
    const afterFirst = await snap();
    const second = await w.call<EmployeeView>("POST", `${w.base}/payroll/employees`, body);
    expect(second.status, second.text).toBeLessThan(300);
    expect(second.body.id).toBe(first.id);
    expect(await snap(), "the same request, replayed, is still one employee").toEqual(afterFirst);
  }, TIMEOUT);

  it("replaying POST payroll/runs with the same client key returns the first run and creates no second record", async () => {
    const body = { clientKey: "e-replay-run", period: "2026-06", runDate: "2026-06-29", lines: [{ employeeId: need().employeeIds.alice }, { employeeId: need().employeeIds.bob }] };
    const first = await w.ok<{ id: string }>("POST", `${w.base}/payroll/runs`, body);
    const afterFirst = await snap();
    const second = await w.call<{ id: string }>("POST", `${w.base}/payroll/runs`, body);
    expect(second.status, second.text).toBeLessThan(300);
    expect(second.body.id).toBe(first.id);
    expect(await snap(), "the same request, replayed, is still one run").toEqual(afterFirst);
  }, TIMEOUT);

  it("an hourly pay run in January 2026 is checked against the minimum wage in force then; one dated before the register starts is refused in plain words, not guessed", async () => {
    const hourly = await w.ok<EmployeeView>("POST", `${w.base}/payroll/employees`, { fullName: "Hank Hourly", tin: "TIN-E-1005", socialSecurityNumber: "SSN-E-2005", payBasis: "hourly", hourlyRate: "12.99" });
    const january = await w.call<{ lines: Array<{ warnings: string[] }> }>("POST", `${w.base}/payroll/runs`, { period: "2026-01", runDate: "2026-01-31", lines: [{ employeeId: hourly.id, hours: "100" }] });
    expect(january.status, january.text).toBe(201);
    expect(january.body.lines[0].warnings).toContain("below_minimum_wage");
    const answer = await w.call<{ error: { code: string; message: string } }>("POST", `${w.base}/payroll/runs`, { period: "2025-03", runDate: "2025-03-31", lines: [{ employeeId: hourly.id, hours: "100" }] });
    expect(answer.status, answer.text).toBe(422);
    expect(answer.body.error.code).toBe("RULE_MISSING");
    expect(answer.body.error.message.length).toBeGreaterThan(10);
  }, TIMEOUT);

  it("ends with no failed domain event and a trial balance that sums to 0", async () => {
    expect(await w.domainEventFailures()).toBe(0);
    const balance = await openBalance(w);
    expect(sumOf(balance.rows.map((row) => row.closingPence))).toBe(0);
    expect(sumOf(balance.rows.map((row) => row.movementPence))).toBe(0);
    expect(penceText(sumOf(balance.rows.map((row) => row.closingPence)))).toBe("0.00");
  }, TIMEOUT);
});
