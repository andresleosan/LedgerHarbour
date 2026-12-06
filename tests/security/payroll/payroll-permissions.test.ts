import { describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../../src/modules/auth/session";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { createMemoryPayrollRepository } from "../../../src/modules/payroll/repository";
import {
  createPayRun,
  importPayrollSummary,
  listEmployees,
  listPayRuns,
  payslipPdf,
  postPayRun,
  prepareEmployerReturn,
  revealEmployeeIdentifiers,
  saveEmployee,
  voidPayRun,
  type PayrollDependencies,
} from "../../../src/modules/payroll/service";
import { createInMemoryOnboardingRepository, defaultOnboardingRepository, type MemoryOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import type { MembershipRole } from "../../../src/modules/permissions/roles";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

vi.mock("../../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET as employeesGet, POST as employeesPost } from "../../../src/app/api/businesses/[businessId]/payroll/employees/route";
import { PATCH as employeePatch } from "../../../src/app/api/businesses/[businessId]/payroll/employees/[employeeId]/route";
import { POST as identifiersPost } from "../../../src/app/api/businesses/[businessId]/payroll/employees/[employeeId]/identifiers/route";
import { GET as runsGet, POST as runsPost } from "../../../src/app/api/businesses/[businessId]/payroll/runs/route";
import { POST as runPost } from "../../../src/app/api/businesses/[businessId]/payroll/runs/[runId]/post/route";
import { POST as runVoid } from "../../../src/app/api/businesses/[businessId]/payroll/runs/[runId]/void/route";
import { GET as payslipGet } from "../../../src/app/api/businesses/[businessId]/payroll/runs/[runId]/payslips/[employeeId]/route";
import { POST as importsPost } from "../../../src/app/api/businesses/[businessId]/payroll/imports/route";
import { GET as returnGet } from "../../../src/app/api/businesses/[businessId]/payroll/employer-return/route";

const identity = (name: string): AuthIdentity => ({ providerUserId: `payroll-sec-${name}`, email: `payroll-sec-${name}@example.test`, displayName: name, emailVerified: true });
const PLAIN_TIN = "JY123456C";
const PLAIN_SSN = "SS7654321";

function join(tenancy: MemoryOnboardingRepository, businessId: BusinessId, userId: string, role: MembershipRole) {
  tenancy.memberships.push({ membershipId: `membership-${userId}`, userId: userId as UserId, businessId, role, isActive: true, status: "active" });
  return userId as UserId;
}

async function seed() {
  const tenancy = createInMemoryOnboardingRepository();
  const dependencies: PayrollDependencies = { tenancyRepository: tenancy, payroll: createMemoryPayrollRepository(), ledger: createMemoryLedgerStore(), today: () => "2026-07-20" };
  const ownerA = identity("owner-a");
  const ownerB = identity("owner-b");
  const a = await createApprovedBusiness(tenancy, "Payroll Security A", ownerA);
  const b = await createApprovedBusiness(tenancy, "Payroll Security B", ownerB);
  const employee = (businessId: BusinessId, owner: AuthIdentity) => saveEmployee(businessId, null, { fullName: "Alex Example", tin: PLAIN_TIN, socialSecurityNumber: PLAIN_SSN, payBasis: "salary", monthlySalary: "3000.00", itisRatePercent: "22", itisNoticeDate: "2026-03-01" }, owner, dependencies);
  const staffA = await employee(a.id, ownerA);
  const staffB = await employee(b.id, ownerB);
  const runB = await createPayRun(b.id, { period: "2026-06", runDate: "2026-06-30", lines: [{ employeeId: staffB.id }] }, ownerB, dependencies);
  await postPayRun(b.id, runB.id, ownerB, dependencies);
  const runA = await createPayRun(a.id, { period: "2026-06", runDate: "2026-06-30", lines: [{ employeeId: staffA.id }] }, ownerA, dependencies);
  await postPayRun(a.id, runA.id, ownerA, dependencies);
  return { tenancy, dependencies, ownerA, ownerB, a, b, staffA, staffB, runA, runB };
}

describe("payroll authorization", () => {
  it("keeps one business's payroll away from another's owner, for every operation", async () => {
    const { dependencies, ownerA, b, staffB, runB } = await seed();
    const outsider = [
      () => listEmployees(b.id, ownerA, dependencies),
      () => saveEmployee(b.id, null, { fullName: "X", payBasis: "salary", monthlySalary: "1.00" }, ownerA, dependencies),
      () => saveEmployee(b.id, staffB.id, { fullName: "X", payBasis: "salary", monthlySalary: "1.00" }, ownerA, dependencies),
      () => revealEmployeeIdentifiers(b.id, staffB.id, ownerA, dependencies),
      () => listPayRuns(b.id, {}, ownerA, dependencies),
      () => createPayRun(b.id, { period: "2026-07", runDate: "2026-07-31", lines: [{ employeeId: staffB.id }] }, ownerA, dependencies),
      () => postPayRun(b.id, runB.id, ownerA, dependencies),
      () => voidPayRun(b.id, runB.id, ownerA, dependencies),
      () => payslipPdf(b.id, runB.id, staffB.id, ownerA, dependencies),
      () => importPayrollSummary(b.id, { period: "2026-07", runDate: "2026-07-31", csv: "employee,gross,itis,primary,secondary,net\n" }, ownerA, dependencies),
      () => prepareEmployerReturn(b.id, "2026-06", ownerA, dependencies),
    ];
    for (const attempt of outsider) await expect(attempt()).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
  });

  it("does not find another business's run or employee through your own business", async () => {
    const { dependencies, ownerA, a, staffB, runB } = await seed();
    await expect(postPayRun(a.id, runB.id, ownerA, dependencies)).rejects.toMatchObject({ code: "PAY_RUN_NOT_FOUND" });
    await expect(payslipPdf(a.id, runB.id, staffB.id, ownerA, dependencies)).rejects.toMatchObject({ code: "PAY_RUN_NOT_FOUND" });
    await expect(revealEmployeeIdentifiers(a.id, staffB.id, ownerA, dependencies)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
    await expect(createPayRun(a.id, { period: "2026-07", runDate: "2026-07-31", lines: [{ employeeId: staffB.id }] }, ownerA, dependencies)).rejects.toMatchObject({ code: "EMPLOYEE_NOT_FOUND" });
  });

  it.each(["viewer", "accountant"] as const)("refuses a %s everything that touches staff or pay runs, and lets them read run totals", async (role) => {
    const { tenancy, dependencies, a, staffA, runA } = await seed();
    const user = join(tenancy, a.id, `payroll-${role}`, role);
    for (const attempt of [
      () => listEmployees(a.id, user, dependencies),
      () => saveEmployee(a.id, null, { fullName: "X", payBasis: "salary", monthlySalary: "1.00" }, user, dependencies),
      () => revealEmployeeIdentifiers(a.id, staffA.id, user, dependencies),
      () => createPayRun(a.id, { period: "2026-07", runDate: "2026-07-31", lines: [{ employeeId: staffA.id }] }, user, dependencies),
      () => postPayRun(a.id, runA.id, user, dependencies),
      () => voidPayRun(a.id, runA.id, user, dependencies),
      () => payslipPdf(a.id, runA.id, staffA.id, user, dependencies),
      () => prepareEmployerReturn(a.id, "2026-06", user, dependencies),
    ]) await expect(attempt()).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
    const runs = await listPayRuns(a.id, {}, user, dependencies);
    expect(runs.map((run) => run.id)).toEqual([runA.id]);
    expect(runs[0].grossPence).toBe(300000);
    expect(runs[0].lines).toEqual([]); // totals only: who is paid what stays with those who manage payroll
  });

  it("shows an administrator identifiers masked and refuses a reveal, while the owner may reveal and it is audited", async () => {
    const { tenancy, dependencies, ownerA, a, staffA } = await seed();
    const administrator = join(tenancy, a.id, "payroll-administrator", "administrator");
    const [view] = await listEmployees(a.id, administrator, dependencies);
    expect(view).toMatchObject({ tin: "******56C", socialSecurityNumber: "******321", identifiersComplete: true });
    expect(JSON.stringify(view)).not.toContain(PLAIN_TIN);
    expect(JSON.stringify(view)).not.toContain(PLAIN_SSN);
    await expect(revealEmployeeIdentifiers(a.id, staffA.id, administrator, dependencies)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
    const rows = await prepareEmployerReturn(a.id, "2026-06", administrator, dependencies);
    expect(rows[0]["Tax Identification Number (TIN)"]).toBe("******56C");
    expect(JSON.stringify(rows)).not.toContain(PLAIN_TIN);
    const full = await prepareEmployerReturn(a.id, "2026-06", ownerA, dependencies);
    expect(full[0]["Tax Identification Number (TIN)"]).toBe(PLAIN_TIN);
    expect(await revealEmployeeIdentifiers(a.id, staffA.id, ownerA, dependencies)).toEqual({ tin: PLAIN_TIN, socialSecurityNumber: PLAIN_SSN });
    const events = await tenancy.listAuditEvents(a.id);
    expect(events.map((event) => event.type)).toEqual(expect.arrayContaining(["payroll_identifiers_revealed", "payroll_return_prepared", "payroll_run_posted", "payroll_employee_created"]));
    expect(JSON.stringify(events)).not.toMatch(/JY123456C|SS7654321/);
  });

  it("stores identifiers only as ciphertext", async () => {
    const { dependencies, a } = await seed();
    const [stored] = await dependencies.payroll!.listEmployees(a.id);
    expect(stored.tinEncrypted).toMatch(/^v1:/);
    expect(JSON.stringify(stored)).not.toMatch(/JY123456C|SS7654321/);
  });
});

describe("payroll routes", () => {
  const params = (values: { businessId: string; employeeId?: string; runId?: string }) => ({ params: Promise.resolve({ employeeId: "e1", runId: "r1", ...values }) });
  const request = (body?: unknown) => new Request("http://localhost/api", { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body) });

  function allRoutes(businessId: string) {
    const p = { businessId };
    return [
      () => employeesGet(request(), params(p)),
      () => employeesPost(request({}), params(p)),
      () => employeePatch(request({}), params(p)),
      () => identifiersPost(request({}), params(p)),
      () => runsGet(request(), params(p)),
      () => runsPost(request({}), params(p)),
      () => runPost(request({}), params(p)),
      () => runVoid(request({}), params(p)),
      () => payslipGet(request(), params(p)),
      () => importsPost(request({}), params(p)),
      () => returnGet(request(), params(p)),
    ];
  }

  it("answers 401 to every route without a signed-in user", async () => {
    vi.mocked(getCurrentIdentity).mockResolvedValue(null);
    for (const call of allRoutes("business-x")) expect((await call()).status).toBe(401);
  });

  it("answers 404 to every route for a user who is not a member of the business", async () => {
    const business = await createApprovedBusiness(defaultOnboardingRepository, "Payroll Route Harbour", identity("route-owner"));
    vi.mocked(getCurrentIdentity).mockResolvedValue(identity("route-stranger"));
    for (const call of allRoutes(business.id)) {
      const response = await call();
      expect(response.status).toBe(404);
      expect(JSON.stringify(await response.json())).not.toMatch(/Payroll Route Harbour/);
    }
  });

  it("lets the owner use the routes on their own business", async () => {
    const owner = identity("route-owner-2");
    const business = await createApprovedBusiness(defaultOnboardingRepository, "Payroll Route Harbour Two", owner);
    vi.mocked(getCurrentIdentity).mockResolvedValue(owner);
    const created = await employeesPost(request({ fullName: "Route Person", tin: PLAIN_TIN, socialSecurityNumber: PLAIN_SSN, payBasis: "salary", monthlySalary: "3000.00" }), params({ businessId: business.id }));
    expect(created.status).toBe(201);
    const text = await created.text();
    expect(text).not.toContain(PLAIN_TIN);
    const { id } = JSON.parse(text) as { id: string };
    const run = await runsPost(request({ period: "2026-06", runDate: "2026-06-30", lines: [{ employeeId: id }] }), params({ businessId: business.id }));
    expect(run.status).toBe(201);
    expect(((await run.json()) as { netPence: number }).netPence).toBe(216000);
    expect((await employeesGet(request(), params({ businessId: business.id }))).status).toBe(200);
  });
});
