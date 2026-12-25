import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import type { ProfileAt } from "../../../src/modules/profile/contract";
import { defaultProfile } from "../../../src/modules/profile/contract";
import { createPayrollInboxSource, createPayrollOpenItemSources, createPayrollTiedCheck, registration, type PayrollRegistrationDependencies } from "../../../src/modules/payroll/registration";
import { createMemoryPayrollRepository } from "../../../src/modules/payroll/repository";
import { createPayRun, postPayRun, saveEmployee, type PayrollDependencies } from "../../../src/modules/payroll/service";
import type { Allocation, AllocationReader } from "../../../src/modules/registry/contract";
import { createInMemoryOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import type { UserId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

async function setup(today = "2026-07-10", employer = true) {
  const tenancy = createInMemoryOnboardingRepository();
  const payroll = createMemoryPayrollRepository();
  const ledger = createMemoryLedgerStore();
  const allocations: Allocation[] = [];
  const reader: AllocationReader = {
    forItem: async (_business, source, itemId) => allocations.filter((allocation) => allocation.source === source && allocation.itemId === itemId),
    forMovement: async () => [],
  };
  const profile: ProfileAt = { ...defaultProfile(), employer };
  const registrationDependencies: PayrollRegistrationDependencies = { payroll: async () => payroll, ledger: async () => ledger, allocations: async () => reader, profiles: async () => ({ profileAt: async () => profile }), today: () => today };
  const dependencies: PayrollDependencies = { tenancyRepository: tenancy, payroll, ledger, today: () => today };
  const owner: AuthIdentity = { providerUserId: "payroll-reg-owner", email: "payroll-reg@example.test", displayName: "Owner", emailVerified: true };
  const business = await createApprovedBusiness(tenancy, "Payroll Registration Harbour", owner);
  const hire = (overrides: Record<string, unknown> = {}) => saveEmployee(business.id, null, { fullName: "Alex Example", tin: "JY123456C", socialSecurityNumber: "SS7654321", payBasis: "salary", monthlySalary: "3000.00", itisRatePercent: "22", itisNoticeDate: "2026-03-01", ...overrides }, owner, dependencies);
  const run = async (employeeId: string, period = "2026-06", runDate = "2026-06-30") => createPayRun(business.id, { period, runDate, lines: [{ employeeId }] }, owner, dependencies);
  return { business, owner, dependencies, registrationDependencies, payroll, ledger, allocations, hire, run };
}

describe("open items", () => {
  it("lists net pay per run and ITIS and contributions per month, as money out, only once posted", async () => {
    const { business, owner, dependencies, registrationDependencies, hire, run } = await setup();
    const sources = createPayrollOpenItemSources(registrationDependencies);
    expect(sources.map((source) => source.source)).toEqual(["net_pay", "itis_payment", "contributions_payment"]);
    const worker = await hire();
    const draft = await run(worker.id);
    for (const source of sources) expect(await source.list(business.id)).toEqual([]);
    await postPayRun(business.id, draft.id, owner, dependencies);
    const items = Object.fromEntries(await Promise.all(sources.map(async (source) => [source.source, await source.list(business.id)])));
    expect(items.net_pay).toEqual([{ source: "net_pay", id: draft.id, account: "wages_payable", contactName: null, date: "2026-06-30", reference: "Pay run 2026-06", outstandingPence: -216000, partsPence: [216000] }]);
    expect(items.itis_payment).toMatchObject([{ id: "2026-06", account: "itis_payable", outstandingPence: -66000 }]);
    expect(items.contributions_payment).toMatchObject([{ id: "2026-06", account: "social_security_payable", outstandingPence: -37500 }]);
  });

  it("reduces what is outstanding by allocations and is unchanged by repeated settled() calls", async () => {
    const { business, owner, dependencies, registrationDependencies, allocations, hire, run } = await setup();
    const [netPay, itis] = createPayrollOpenItemSources(registrationDependencies);
    const worker = await hire();
    const posted = await run(worker.id);
    await postPayRun(business.id, posted.id, owner, dependencies);
    allocations.push({ id: "a1", movementId: "m1", source: "net_pay", itemId: posted.id, account: "wages_payable", amountPence: 100000, date: "2026-07-01" });
    await netPay.settled(business.id, posted.id, 100000, "2026-07-01");
    await netPay.settled(business.id, posted.id, 100000, "2026-07-01");
    expect((await netPay.list(business.id))[0].outstandingPence).toBe(-116000);
    allocations.push({ id: "a2", movementId: "m2", source: "net_pay", itemId: posted.id, account: "wages_payable", amountPence: 116000, date: "2026-07-02" });
    expect(await netPay.list(business.id)).toEqual([]);
    expect(await itis.list(business.id)).toHaveLength(1);
  });
});

describe("payroll_tied", () => {
  const range = { from: "2026-01-01", to: "2026-12-31" };
  it("is not applicable with no pay runs, open with a draft, done once the books agree", async () => {
    const { business, owner, dependencies, registrationDependencies, hire, run } = await setup();
    const check = createPayrollTiedCheck(registrationDependencies);
    expect((await check.run(business.id, range)).status).toBe("not_applicable");
    const worker = await hire();
    const draft = await run(worker.id);
    expect((await check.run(business.id, range)).status).toBe("open");
    await postPayRun(business.id, draft.id, owner, dependencies);
    expect((await check.run(business.id, range)).status).toBe("done");
  });

  it("is open when a posted run has no matching entry in the books", async () => {
    const { business, owner, dependencies, registrationDependencies, payroll, hire, run } = await setup();
    const worker = await hire();
    const posted = await run(worker.id);
    await postPayRun(business.id, posted.id, owner, dependencies);
    await payroll.savePayRun({ ...(await payroll.getPayRun(business.id, posted.id))!, netPence: 1, grossPence: 1 + 66000 + 18000 });
    const result = await createPayrollTiedCheck(registrationDependencies).run(business.id, range);
    expect(result.status).toBe("open");
    expect(result.detail).toContain("2026-06");
  });
});

describe("inbox", () => {
  it("asks for last month's run, missing numbers and an old rate notice, and only for employers", async () => {
    const { business, registrationDependencies, hire } = await setup("2026-07-10");
    await hire({ fullName: "No Numbers", tin: null, itisNoticeDate: "2025-02-01" });
    const items = await createPayrollInboxSource(registrationDependencies).list(business.id, "actor" as UserId);
    expect(items.map((item) => item.kind)).toEqual(["payroll_run_due", "payroll_identifiers_missing", "payroll_rate_notice_old"]);
    expect(items[0]).toMatchObject({ dueDate: "2026-07-15", urgency: 2 });

    const late = await setup("2026-07-20");
    expect((await createPayrollInboxSource(late.registrationDependencies).list(late.business.id, "actor" as UserId))[0].urgency).toBe(3);

    const notEmployer = await setup("2026-07-10", false);
    expect(await createPayrollInboxSource(notEmployer.registrationDependencies).list(notEmployer.business.id, "actor" as UserId)).toEqual([]);
  });

  it("does not ask for a run once last month is posted", async () => {
    const { business, owner, dependencies, registrationDependencies, hire, run } = await setup("2026-07-10");
    const worker = await hire();
    await postPayRun(business.id, (await run(worker.id)).id, owner, dependencies);
    expect(await createPayrollInboxSource(registrationDependencies).list(business.id, "actor" as UserId)).toEqual([]);
  });
});

describe("registration", () => {
  it("shows the payroll page only to an employer", () => {
    const [item] = registration.navItems;
    expect(item).toMatchObject({ key: "payroll", href: "/payroll", labelKey: "payroll.nav.payroll" });
    expect(item.visible({ ...defaultProfile(), employer: true })).toBe(true);
    expect(item.visible(defaultProfile())).toBe(false);
  });
});

describe("the app never moves money (PAY-9)", () => {
  const files = (directory: string): string[] => readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
  const roots = ["src/modules/payroll", "src/app/api/businesses/[businessId]/payroll", "src/app/(app)/business/[businessId]/payroll"];
  const sources = roots.flatMap((root) => { try { return files(join(process.cwd(), root)); } catch { return []; } }).filter((path) => /\.tsx?$/.test(path));

  it("has files to scan", () => expect(sources.length).toBeGreaterThan(10));

  it("never writes a movement, an allocation or a transfer and never calls out", () => {
    for (const path of sources) {
      const code = readFileSync(path, "utf8");
      expect(code, path).not.toMatch(/moneyRepository|createMovement|createTransfer|createManualMovement|allocationWriter|\.allocate\(|stripe|payout|bank_transfer_api/i);
    }
  });

  it("only calls its own payroll API from the page", () => {
    for (const path of sources) {
      const code = readFileSync(path, "utf8");
      if (/\bfetch\(/.test(code)) expect(code, path).toMatch(/const api = `\/api\/businesses\/\$\{businessId\}\/payroll`/);
      expect(code, path).not.toMatch(/https?:\/\//);
    }
  });

  it("has no route that pays", () => {
    const routes = sources.filter((path) => path.endsWith("route.ts"));
    for (const path of routes) expect(path, path).not.toMatch(/pay(?:ment)?s?\/route\.ts$|remit|transfer/i);
    for (const path of routes) {
      const exported = [...readFileSync(path, "utf8").matchAll(/export async function (\w+)/g)].map((match) => match[1]);
      expect(exported.every((method) => ["GET", "POST", "PATCH"].includes(method)), path).toBe(true);
    }
  });
});
