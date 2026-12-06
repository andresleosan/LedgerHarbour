import { afterEach, describe, expect, it, vi } from "vitest";

// Each PostgreSQL case builds a fresh in-process database from every migration.
vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

import { createTestDatabase } from "../../../src/db/test-database";
import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import type { LedgerStore } from "../../../src/modules/ledger/contract";
import { employerReturnRows, EMPLOYER_RETURN_FIELDS } from "../../../src/modules/payroll/employer-return";
import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { createMemoryPayrollRepository, PayrollError, type PayrollRepository } from "../../../src/modules/payroll/repository";
import {
  createPayRun,
  importPayrollSummary,
  listPayRuns,
  payslipPdf,
  postPayRun,
  saveEmployee,
  voidPayRun,
  type PayrollDependencies,
} from "../../../src/modules/payroll/service";
import { setRuleSource } from "../../../src/modules/rules";
import { createInMemoryOnboardingRepository, type OnboardingRepository } from "../../../src/modules/tenancy/business-service";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

let counter = 0;
const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  setRuleSource(null);
  while (closers.length) await closers.pop()!();
});

async function setup(mode: "memory" | "postgres") {
  let tenancy: OnboardingRepository;
  let payroll: PayrollRepository;
  if (mode === "memory") {
    tenancy = createInMemoryOnboardingRepository();
    payroll = createMemoryPayrollRepository();
  } else {
    const database = await createTestDatabase();
    closers.push(database.close);
    const context = createPersistenceContext({ mode: "postgres", database: database.db });
    tenancy = context.tenancyRepository;
    payroll = context.payrollRepository;
  }
  // The PostgreSQL ledger waits on the ledger task; the memory ledger stands in for it in both modes.
  const ledger: LedgerStore = createMemoryLedgerStore();
  let ids = 0;
  const dependencies: PayrollDependencies = { tenancyRepository: tenancy, payroll, ledger, today: () => "2026-07-20", newId: () => `00000000-0000-4000-8000-${String(++ids + counter * 1000).padStart(12, "0")}` };
  counter += 1;
  const owner: AuthIdentity = { providerUserId: `payroll-${mode}-${counter}`, email: `payroll-${mode}-${counter}@example.test`, displayName: "Payroll owner", emailVerified: true };
  const business = await createApprovedBusiness(tenancy, `Payroll Harbour ${mode} ${counter}`, owner);
  const hire = (businessId: BusinessId, overrides: Record<string, unknown> = {}) => saveEmployee(businessId, null, {
    fullName: "Alex Example",
    tin: "JY123456C",
    socialSecurityNumber: "SS7654321",
    payBasis: "salary",
    monthlySalary: "3000.00",
    itisRatePercent: "22",
    itisNoticeDate: "2026-03-01",
    ...overrides,
  }, owner, dependencies);
  return { tenancy, payroll, ledger, dependencies, owner, business, hire };
}

const salaryRun = (employeeId: string, overrides: Record<string, unknown> = {}) => ({ period: "2026-06", runDate: "2026-06-30", lines: [{ employeeId }], ...overrides });
const TOTALS = { grossPence: 300000, itisPence: 66000, primaryPence: 18000, secondaryPence: 19500, netPence: 216000 };

describe.each(["memory", "postgres"] as const)("payroll service (%s)", (mode) => {
  it("calculates a salary run, posts it once and leaves the books balanced", async () => {
    const { dependencies, owner, business, hire, ledger } = await setup(mode);
    const employee = await hire(business.id);
    const run = await createPayRun(business.id, salaryRun(employee.id), owner, dependencies);
    expect(run).toMatchObject({ status: "draft", ...TOTALS });
    const posted = await postPayRun(business.id, run.id, owner, dependencies);
    await postPayRun(business.id, run.id, owner, dependencies);
    expect(posted.status).toBe("posted");
    expect(await ledger.listEntries(business.id, { sourceKind: "pay_run", sourceId: run.id })).toHaveLength(1);
    const balances = await ledger.balances(business.id, { to: "2026-12-31" });
    expect(Object.fromEntries(balances)).toEqual({
      "expense.wages": 300000,
      "expense.employer_contributions": 19500,
      wages_payable: -216000,
      itis_payable: -66000,
      social_security_payable: -37500,
    });
    expect((await listPayRuns(business.id, { status: "posted" }, owner, dependencies)).map((item) => item.id)).toEqual([run.id]);
  });

  it("recalculates a draft sent again instead of adding a second run", async () => {
    const { dependencies, owner, business, hire } = await setup(mode);
    const employee = await hire(business.id);
    const first = await createPayRun(business.id, { ...salaryRun(employee.id), payRunId: "run-fixed" }, owner, dependencies);
    await createPayRun(business.id, { ...salaryRun(employee.id, { lines: [{ employeeId: employee.id, grossPence: 700000 }] }), payRunId: first.id }, owner, dependencies);
    const runs = await listPayRuns(business.id, {}, owner, dependencies);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ grossPence: 700000, primaryPence: 36372, secondaryPence: 39403 + 2345 });
  });

  it("flags a missing or old rate notice and a rate below the minimum wage", async () => {
    const { dependencies, owner, business, hire } = await setup(mode);
    const none = await hire(business.id, { fullName: "No Notice", itisRatePercent: null, itisNoticeDate: null });
    const old = await hire(business.id, { fullName: "Old Notice", itisNoticeDate: "2025-04-01" });
    const low = await hire(business.id, { fullName: "Low Rate", payBasis: "hourly", monthlySalary: null, hourlyRate: "13.58" });
    const run = await createPayRun(business.id, { period: "2026-06", runDate: "2026-06-30", lines: [{ employeeId: none.id }, { employeeId: old.id }, { employeeId: low.id, hours: "100" }] }, owner, dependencies);
    const warnings = Object.fromEntries(run.lines.map((line) => [line.employeeId, line.warnings]));
    expect(warnings[none.id]).toEqual(["no_rate_notice"]);
    expect(warnings[old.id]).toEqual(["rate_notice_old"]);
    expect(warnings[low.id]).toEqual(["below_minimum_wage"]);
    expect(run.lines.find((line) => line.employeeId === low.id)?.grossPence).toBe(135800);
    expect(run.lines.find((line) => line.employeeId === none.id)?.itisPence).toBe(66000); // default rate
  });

  it("gives a director with 50% or more no Class 1 but still ITIS", async () => {
    const { dependencies, owner, business, hire } = await setup(mode);
    const director = await hire(business.id, { isDirector: true, shareholdingPercent: "50" });
    const run = await createPayRun(business.id, salaryRun(director.id), owner, dependencies);
    expect(run.lines[0]).toMatchObject({ itisPence: 66000, primaryPence: 0, secondaryPence: 0, netPence: 234000, contributionClass: "class_2" });
    await postPayRun(business.id, run.id, owner, dependencies);
  });

  it("uses the 2027 limits for a January 2027 run", async () => {
    const { dependencies, owner, business, hire } = await setup(mode);
    const employee = await hire(business.id, { monthlySalary: "7000.00", itisNoticeDate: "2027-01-02" });
    const run = await createPayRun(business.id, { period: "2027-01", runDate: "2027-01-31", lines: [{ employeeId: employee.id }] }, owner, dependencies);
    expect(run.lines[0]).toMatchObject({ primaryPence: 37872 });
    expect(run.lines[0].warnings).toEqual([]);
  });

  it("posts an imported summary as the same entry as a calculated run and calculates nothing", async () => {
    const calculated = await setup(mode);
    const worker = await calculated.hire(calculated.business.id);
    const run = await createPayRun(calculated.business.id, salaryRun(worker.id), calculated.owner, calculated.dependencies);
    await postPayRun(calculated.business.id, run.id, calculated.owner, calculated.dependencies);
    const expected = (await calculated.ledger.listEntries(calculated.business.id, { sourceKind: "pay_run" }))[0].lines;

    const other = await setup(mode);
    await other.hire(other.business.id);
    setRuleSource({ rows: () => { throw new Error("the import must not read a rule"); } });
    const csv = "employee,gross,itis,primary,secondary,net\nAlex Example,3000.00,660.00,180.00,195.00,2160.00\n";
    const imported = await importPayrollSummary(other.business.id, { period: "2026-06", runDate: "2026-06-30", csv }, other.owner, other.dependencies);
    const again = await importPayrollSummary(other.business.id, { period: "2026-06", runDate: "2026-06-30", csv }, other.owner, other.dependencies);
    setRuleSource(null);
    expect(again.id).toBe(imported.id);
    expect(imported).toMatchObject({ source: "imported", status: "posted", ...TOTALS });
    const entries = await other.ledger.listEntries(other.business.id, { sourceKind: "pay_run" });
    expect(entries).toHaveLength(1);
    expect(entries[0].lines).toEqual(expected);
  });

  it("refuses an imported row that would not balance or names nobody", async () => {
    const { dependencies, owner, business, hire } = await setup(mode);
    await hire(business.id);
    const bad = (csv: string) => importPayrollSummary(business.id, { period: "2026-06", runDate: "2026-06-30", csv }, owner, dependencies);
    await expect(bad("employee,gross,itis,primary,secondary,net\nAlex Example,3000.00,660.00,180.00,195.00,2000.00\n")).rejects.toMatchObject({ code: "IMPORT_INVALID" });
    await expect(bad("employee,gross,itis,primary,secondary,net\nNobody,3000.00,660.00,180.00,195.00,2160.00\n")).rejects.toMatchObject({ code: "IMPORT_INVALID" });
  });

  it("blocks the employer return for an employee with no TIN or Social Security number", async () => {
    const { dependencies, payroll, owner, business, hire } = await setup(mode);
    const complete = await hire(business.id, { fullName: "Complete Person" });
    const incomplete = await hire(business.id, { fullName: "Missing Number", tin: null });
    const run = await createPayRun(business.id, { period: "2026-06", runDate: "2026-06-30", lines: [{ employeeId: complete.id }, { employeeId: incomplete.id }] }, owner, dependencies);
    await postPayRun(business.id, run.id, owner, dependencies);
    const error = await employerReturnRows(business.id, "2026-06", { payroll }).catch((caught) => caught);
    expect(error).toBeInstanceOf(PayrollError);
    expect(error).toMatchObject({ code: "IDENTIFIERS_MISSING", detail: { employeeIds: [incomplete.id] } });
    expect(JSON.stringify(error.detail) + error.message).not.toMatch(/SS7654321|JY123456C/);
  });

  it("returns one row per paid employee with the fields of the online form", async () => {
    const { dependencies, payroll, owner, business, hire } = await setup(mode);
    const first = await hire(business.id, { fullName: "Beth Example", contractType: "part_time", weeklyHours: "20", registrationCard: "A" });
    const second = await hire(business.id, { fullName: "Alex Example", tin: "JY999999D", socialSecurityNumber: "SS1111111" });
    const run = await createPayRun(business.id, { period: "2026-06", runDate: "2026-06-30", lines: [{ employeeId: first.id }, { employeeId: second.id }] }, owner, dependencies);
    await postPayRun(business.id, run.id, owner, dependencies);
    const rows = await employerReturnRows(business.id, "2026-06", { payroll });
    expect(rows.map((row) => row.Name)).toEqual(["Alex Example", "Beth Example"]);
    expect(Object.keys(rows[0])).toEqual([...EMPLOYER_RETURN_FIELDS]);
    expect(rows[1]).toMatchObject({
      "Tax Identification Number (TIN)": "JY123456C",
      "Gross taxable pay this month": "3000.00",
      "Effective rate %": "22.00",
      "Tax deducted": "660.00",
      "Employee primary contributions": "180.00",
      "Employer secondary contributions": "195.00",
      "Social Security pay this month": "3000.00",
      "Class 1 or Class 2 contributions": "Class 1",
      "Contract type": "Part time",
      "Weekly contracted hours": "20.00",
      "Superannuation this month": "",
    });
    // The rate in the row is the rate the pay was taxed at, even for someone with no notice (the default rate).
    const noNotice = await hire(business.id, { fullName: "Carl Example", tin: "JY555555E", socialSecurityNumber: "SS2222222", itisRatePercent: null, itisNoticeDate: null });
    const second2 = await createPayRun(business.id, { period: "2026-08", runDate: "2026-08-31", lines: [{ employeeId: noNotice.id }] }, owner, dependencies);
    await postPayRun(business.id, second2.id, owner, dependencies);
    expect((await employerReturnRows(business.id, "2026-08", { payroll }))[0]).toMatchObject({ "Effective rate %": "22.00", "Tax deducted": "660.00" });
    const masked = await employerReturnRows(business.id, "2026-06", { payroll, maskIdentifiers: true });
    expect(masked[1]["Tax Identification Number (TIN)"]).toBe("******56C");
    expect(await employerReturnRows(business.id, "2026-05", { payroll })).toEqual([]);
  });

  it("makes a payslip that states gross pay, each deduction with its purpose, net pay, payment method and ITIS rate", async () => {
    const { dependencies, owner, business, hire } = await setup(mode);
    const employee = await hire(business.id, { paymentMethod: "cheque" });
    const run = await createPayRun(business.id, salaryRun(employee.id), owner, dependencies);
    const text = extractPdfText(await payslipPdf(business.id, run.id, employee.id, owner, dependencies)).replace(/\s*\n\s*/g, " ");
    for (const expected of ["Gross pay", "£3000.00", "Income tax (ITIS)", "Revenue Jersey", "22.00%", "-£660.00", "Social security", "Class 1 contribution", "-£180.00", "Net pay", "£2160.00", "Cheque"]) {
      expect(text).toContain(expected);
    }
    expect(text).not.toContain("JY123456C");
  });

  it("states no ITIS rate on the payslip of an imported line", async () => {
    const { dependencies, owner, business, hire } = await setup(mode);
    const employee = await hire(business.id);
    const csv = "employee,gross,itis,primary,secondary,net\nAlex Example,3000.00,660.00,180.00,195.00,2160.00\n";
    const imported = await importPayrollSummary(business.id, { period: "2026-06", runDate: "2026-06-30", csv }, owner, dependencies);
    const text = extractPdfText(await payslipPdf(business.id, imported.id, employee.id, owner, dependencies)).replace(/\s*\n\s*/g, " ");
    expect(text).toContain("Income tax rate applied: not stated");
  });

  it("reverses a voided run in the books", async () => {
    const { dependencies, owner, business, hire, ledger } = await setup(mode);
    const employee = await hire(business.id);
    const run = await createPayRun(business.id, salaryRun(employee.id), owner, dependencies);
    await postPayRun(business.id, run.id, owner, dependencies);
    const voided = await voidPayRun(business.id, run.id, owner, dependencies);
    expect(voided.status).toBe("void");
    expect([...(await ledger.balances(business.id, { to: "2026-12-31" })).values()].every((value) => value === 0)).toBe(true);
  });

  it("refuses to post into a locked period and leaves the run a draft", async () => {
    const { dependencies, owner, business, hire, ledger } = await setup(mode);
    const employee = await hire(business.id);
    const run = await createPayRun(business.id, salaryRun(employee.id), owner, dependencies);
    await ledger.lock(business.id, { from: "2026-06-01", to: "2026-06-30", kind: "month", reason: "test" }, (await dependencies.tenancyRepository!.findBusiness(business.id))!.createdBy);
    await expect(postPayRun(business.id, run.id, owner, dependencies)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
    expect((await listPayRuns(business.id, {}, owner, dependencies))[0].status).toBe("draft");
  });
});
