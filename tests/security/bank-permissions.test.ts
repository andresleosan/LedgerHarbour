import { describe, expect, it, vi } from "vitest";

import type { AuthIdentity } from "../../src/modules/auth/auth-provider";
import { getCurrentIdentity } from "../../src/modules/auth/session";
import { importHeadings, listHeadings, resolveDefaultHeadingRepository, type TemplateHeadingInput } from "../../src/modules/accounting/heading-service";
import { resolveDefaultMoneyRepository } from "../../src/modules/accounting/money-repository";
import { createFinancialYear, createMoneyAccount, listMovements, type MoneyDependencies } from "../../src/modules/accounting/money-service";
import { codeStatementMovement, importStatement, listUncodedStatementMovements } from "../../src/modules/accounting/statement-import-service";
import { resolveDefaultTemplateRepository } from "../../src/modules/accounting/template-service";
import { createLoan, listLoans } from "../../src/modules/bank/loans";
import { resolveDefaultBankRepository } from "../../src/modules/bank/repository";
import { createCodingRule, listCodingRules } from "../../src/modules/bank/rules";
import { listStatementPeriods } from "../../src/modules/bank/statement-periods";
import type { BankDependencies } from "../../src/modules/bank/context";
import { defaultOnboardingRepository, type OnboardingActor } from "../../src/modules/tenancy/business-service";
import { resetPersistenceContextForTests } from "../../src/modules/persistence/repository-factory";
import type { AccountSheet } from "../../src/modules/workbook/template-profile";
import type { BusinessId, UserId } from "../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../helpers/business-fixtures";

vi.mock("../../src/modules/auth/session", () => ({ getCurrentIdentity: vi.fn() }));

import { GET as periodsGet } from "../../src/app/api/businesses/[businessId]/bank/periods/route";
import { GET as periodGet, PATCH as periodPatch } from "../../src/app/api/businesses/[businessId]/bank/periods/[periodId]/route";
import { GET as coverageGet, POST as coveragePost } from "../../src/app/api/businesses/[businessId]/bank/coverage/route";
import { GET as rulesGet, POST as rulesPost } from "../../src/app/api/businesses/[businessId]/bank/rules/route";
import { GET as ruleGet, PATCH as rulePatch } from "../../src/app/api/businesses/[businessId]/bank/rules/[ruleId]/route";
import { GET as allocationsGet, POST as allocationsPost } from "../../src/app/api/businesses/[businessId]/bank/allocations/route";
import { GET as openItemsGet } from "../../src/app/api/businesses/[businessId]/bank/open-items/route";
import { GET as suggestionsGet, POST as suggestionsPost } from "../../src/app/api/businesses/[businessId]/bank/suggestions/route";
import { PATCH as kindPatch } from "../../src/app/api/businesses/[businessId]/bank/movements/[movementId]/kind/route";
import { GET as ownerMoneyGet } from "../../src/app/api/businesses/[businessId]/bank/owner-money/route";
import { GET as loansGet, POST as loansPost } from "../../src/app/api/businesses/[businessId]/bank/loans/route";
import { POST as repaymentsPost } from "../../src/app/api/businesses/[businessId]/bank/loans/repayments/route";
import { POST as cashCountsPost } from "../../src/app/api/businesses/[businessId]/bank/cash-counts/route";

// Synthetic statement: invented lines only.
const user = (value: string) => value as UserId;
const csv = "Date,Description,Amount\n2026-05-01,Card takings,50.00\n2026-05-02,Bank fee,-2.50";
const headingInputs: TemplateHeadingInput[] = [{ position: 1, templateValue: "Sales", valueType: "text", group: "income", order: 1, blockedReason: null }];
const identity = (name: string): AuthIdentity => ({ provider: "firebase", providerUserId: `bank-perm-${name}`, email: `bank-perm-${name}@example.com`, displayName: name, emailVerified: true });
const ownerA = identity("owner-a");
const ownerB = identity("owner-b");
const outsider = identity("outsider");

const mockedIdentity = vi.mocked(getCurrentIdentity);
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const get = (query = "") => new Request(`http://localhost/api${query}`);
const send = (method: string, body: unknown) => new Request("http://localhost/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function seed(name: string, owner: OnboardingActor) {
  const headings = resolveDefaultHeadingRepository();
  const templates = resolveDefaultTemplateRepository();
  const dependencies: BankDependencies & MoneyDependencies = { tenancyRepository: defaultOnboardingRepository, headings, templates, money: resolveDefaultMoneyRepository(), bank: resolveDefaultBankRepository() };
  const business = await createApprovedBusiness(defaultOnboardingRepository, name, owner);
  await importHeadings(business.id, headingInputs, owner, { tenancyRepository: defaultOnboardingRepository, headings });
  const [heading] = await listHeadings(business.id, owner, { tenancyRepository: defaultOnboardingRepository, headings });
  await templates.upsert({
    id: `template-${business.id}`, businessId: business.id, privateObjectKey: "key", originalFileName: "Accounts.xlsx", sizeBytes: 1, checksum: "a".repeat(64),
    profile: { sheets: [{ name: "Main Bank" }, { name: "Cash" }] as AccountSheet[], defects: [] }, uploadedBy: user("seed"), createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const year = await createFinancialYear(business.id, { startDate: "2026-04-06", endDate: "2027-04-05" }, owner, dependencies);
  const bank = await createMoneyAccount(business.id, { name: "Main bank", kind: "bank", sheetName: "Main Bank" }, owner, dependencies);
  const cash = await createMoneyAccount(business.id, { name: "Till", kind: "cash", sheetName: "Cash" }, owner, dependencies);
  const imported = await importStatement(business.id, { accountId: bank.id, csv, period: { start: "2026-05-01", end: "2026-05-31", openingPence: 0, closingPence: 4750 } }, owner, dependencies);
  const lines = await listUncodedStatementMovements(business.id, year.id, owner, dependencies);
  const takings = lines.find((line) => line.narrative === "Card takings")!;
  const fee = lines.find((line) => line.narrative === "Bank fee")!;
  await codeStatementMovement(business.id, takings.id, heading.id, owner, dependencies);
  const rule = await createCodingRule(business.id, { descriptionContains: "Bank fee", direction: "out", headingId: heading.id }, owner, dependencies);
  const loan = await createLoan(business.id, { lender: "Harbour Lender", principalPence: 100000, drawnOn: "2026-05-01" }, owner, dependencies);
  const snapshot = async () => JSON.stringify({
    periods: await listStatementPeriods(business.id, undefined, owner, dependencies),
    rules: await listCodingRules(business.id, owner, dependencies),
    loans: await listLoans(business.id, owner, dependencies),
    movements: await listMovements(business.id, { yearId: year.id }, owner, dependencies),
  });
  return { businessId: business.id, heading, periodId: imported.statementPeriodId, ruleId: rule.id, loanId: loan.id, takingsId: takings.id, feeId: fee.id, bankId: bank.id, cashId: cash.id, snapshot };
}

type Side = Awaited<ReturnType<typeof seed>>;
type Call = { name: string; byId: boolean; run: () => Promise<Response> };

/** Every bank route once, with valid bodies, so a refusal can only come from access or from the ids. `ids` supplies the id-carrying fields. */
function calls(businessId: BusinessId, ids: Side): Call[] {
  const p = params({ businessId });
  const call = (name: string, byId: boolean, run: () => Promise<Response>): Call => ({ name, byId, run });
  return [
    call("periods GET", false, () => periodsGet(get(), p)),
    call("periods GET by account", true, () => periodsGet(get(`?accountId=${ids.bankId}`), p)),
    call("period GET", true, () => periodGet(get(), params({ businessId, periodId: ids.periodId }))),
    call("period PATCH reconcile", true, () => periodPatch(send("PATCH", { action: "reconcile" }), params({ businessId, periodId: ids.periodId }))),
    call("period PATCH balances", true, () => periodPatch(send("PATCH", { action: "balances", openingPence: 1, closingPence: 2 }), params({ businessId, periodId: ids.periodId }))),
    call("period PATCH evidence", true, () => periodPatch(send("PATCH", { action: "evidence", documentId: "document-1" }), params({ businessId, periodId: ids.periodId }))),
    call("coverage GET", true, () => coverageGet(get(`?accountId=${ids.bankId}&from=2026-05-01&to=2026-05-31`), p)),
    call("coverage POST", true, () => coveragePost(send("POST", { accountId: ids.bankId, from: "2026-06-01", to: "2026-06-30" }), p)),
    call("rules GET", false, () => rulesGet(get(), p)),
    call("rules POST", true, () => rulesPost(send("POST", { descriptionContains: "Fuel stop", headingId: ids.heading.id }), p)),
    call("rules POST from movement", true, () => rulesPost(send("POST", { movementId: ids.takingsId }), p)),
    call("rule GET", true, () => ruleGet(get(), params({ businessId, ruleId: ids.ruleId }))),
    call("rule PATCH", true, () => rulePatch(send("PATCH", { isActive: false }), params({ businessId, ruleId: ids.ruleId }))),
    call("allocations GET", true, () => allocationsGet(get(`?movementId=${ids.feeId}`), p)),
    call("allocations POST", true, () => allocationsPost(send("POST", { movementId: ids.feeId, parts: [{ source: "loan", itemId: ids.loanId, amountPence: 250 }] }), p)),
    call("open-items GET", false, () => openItemsGet(get(), p)),
    call("suggestions GET", true, () => suggestionsGet(get(`?movementId=${ids.feeId}`), p)),
    call("movement kind PATCH", true, () => kindPatch(send("PATCH", { kind: "owner_out" }), params({ businessId, movementId: ids.feeId }))),
    call("owner-money GET", false, () => ownerMoneyGet(get("?from=2026-05-01&to=2026-05-31"), p)),
    call("loans GET", false, () => loansGet(get(), p)),
    call("loans POST", false, () => loansPost(send("POST", { lender: "Second Lender", principalPence: 5000, drawnOn: "2026-05-02" }), p)),
    call("loan repayment POST", true, () => repaymentsPost(send("POST", { movementId: ids.feeId, loanId: ids.loanId, capitalPence: 250, interestPence: 0 }), p)),
    call("cash count POST", true, () => cashCountsPost(send("POST", { accountId: ids.cashId, date: "2026-05-31", countedPence: 0 }), p)),
  ];
}

async function fixture() {
  delete process.env.PERSISTENCE_MODE;
  await resetPersistenceContextForTests();
  const stamp = `${Date.now()}-${Math.random()}`;
  const a = await seed(`Bank Perm A ${stamp}`, ownerA);
  const b = await seed(`Bank Perm B ${stamp}`, ownerB);
  return { a, b };
}

describe("bank routes permission matrix", () => {
  it("answers 401 to every route when nobody is signed in", async () => {
    const { a } = await fixture();
    const before = await a.snapshot();
    mockedIdentity.mockResolvedValue(null);
    for (const call of calls(a.businessId, a)) expect({ name: call.name, status: (await call.run()).status }).toEqual({ name: call.name, status: 401 });
    expect(await a.snapshot()).toBe(before);
  });

  it.each([["outsider", outsider], ["the other business's owner", ownerB]])("refuses %s on every route and changes nothing", async (_label, caller) => {
    const { a, b } = await fixture();
    const [beforeA, beforeB] = [await a.snapshot(), await b.snapshot()];
    mockedIdentity.mockResolvedValue(caller);
    for (const call of calls(a.businessId, a)) {
      const response = await call.run();
      expect({ name: call.name, status: response.status }).toEqual({ name: call.name, status: 404 });
      expect((await response.json()).error.code).toBe("BUSINESS_ACCESS_DENIED");
    }
    expect([await a.snapshot(), await b.snapshot()]).toEqual([beforeA, beforeB]);
  });

  it("does not let one business's owner read or change another business's period, rule, loan, line or account by id", async () => {
    const { a, b } = await fixture();
    const [beforeA, beforeB] = [await a.snapshot(), await b.snapshot()];
    mockedIdentity.mockResolvedValue(ownerA);
    // A's own business, B's ids.
    for (const call of calls(a.businessId, b).filter((candidate) => candidate.byId)) {
      const response = await call.run();
      // Allocations are read by business and line, so another business's line is an empty list, not a leak.
      if (call.name === "allocations GET") expect([response.status, await response.json()]).toEqual([200, []]);
      else expect({ name: call.name, status: response.status }).toEqual({ name: call.name, status: 404 });
    }
    // B's ids through A's own movement and B's loan.
    const loanOfB = await repaymentsPost(send("POST", { movementId: a.feeId, loanId: b.loanId, capitalPence: 250, interestPence: 0 }), params({ businessId: a.businessId }));
    expect({ status: loanOfB.status, body: await loanOfB.json() }).toMatchObject({ status: 404, body: { error: { code: "LOAN_NOT_FOUND" } } });
    // Bulk confirm refuses a line one by one, so the response is 200 but the line of B is refused and untouched.
    const confirmed = await suggestionsPost(send("POST", { confirmations: [{ movementId: b.feeId, heading: a.heading.id }, { movementId: b.takingsId, source: "loan", itemId: b.loanId }] }), params({ businessId: a.businessId }));
    expect(confirmed.status).toBe(200);
    expect((await confirmed.json()).map((row: { ok: boolean }) => row.ok)).toEqual([false, false]);
    expect([await a.snapshot(), await b.snapshot()]).toEqual([beforeA, beforeB]);

    // And each id is still readable and editable by its own owner.
    mockedIdentity.mockResolvedValue(ownerB);
    expect((await periodGet(get(), params({ businessId: b.businessId, periodId: b.periodId }))).status).toBe(200);
    expect((await ruleGet(get(), params({ businessId: b.businessId, ruleId: b.ruleId }))).status).toBe(200);
    expect((await loansGet(get(), params({ businessId: b.businessId }))).status).toBe(200);
  });

  it("rejects unknown fields, bad shapes and missing queries before touching the services", async () => {
    const { a } = await fixture();
    const beforeA = await a.snapshot();
    const p = params({ businessId: a.businessId });
    mockedIdentity.mockResolvedValue(ownerA);
    for (const response of [
      await periodPatch(send("PATCH", { action: "reconcile", extra: 1 }), params({ businessId: a.businessId, periodId: a.periodId })),
      await periodPatch(send("PATCH", { action: "balances", openingPence: 1.5, closingPence: 2 }), params({ businessId: a.businessId, periodId: a.periodId })),
      await periodPatch(send("PATCH", { action: "delete" }), params({ businessId: a.businessId, periodId: a.periodId })),
      await coverageGet(get(`?accountId=${a.bankId}&from=2026-05-01`), p),
      await coverageGet(get(), p),
      await coveragePost(send("POST", { accountId: a.bankId, from: "2026-06-01" }), p),
      await rulesPost(send("POST", { descriptionContains: "x", headingId: a.heading.id, isAdmin: true }), p),
      await rulePatch(send("PATCH", { isActive: "no" }), params({ businessId: a.businessId, ruleId: a.ruleId })),
      await allocationsGet(get(), p),
      await allocationsPost(send("POST", { movementId: a.feeId, parts: [{ source: "loan", itemId: a.loanId, amountPence: 1.5 }] }), p),
      await suggestionsGet(get(), p),
      await suggestionsPost(send("POST", { confirmations: Array.from({ length: 201 }, () => ({ movementId: a.feeId, heading: a.heading.id })) }), p),
      await suggestionsPost(send("POST", { confirmations: [{ movementId: a.feeId, heading: a.heading.id, source: "loan" }] }), p),
      await kindPatch(send("PATCH", { kind: "bank" }), params({ businessId: a.businessId, movementId: a.feeId })),
      await ownerMoneyGet(get("?from=2026-05-01"), p),
      await loansPost(send("POST", { lender: "x", principalPence: "5", drawnOn: "2026-05-02" }), p),
      await repaymentsPost(send("POST", { movementId: a.feeId, loanId: a.loanId, capitalPence: 250 }), p),
      await cashCountsPost(send("POST", { accountId: a.cashId, date: "2026-05-31", countedPence: 1.5 }), p),
    ]) expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 400, body: { error: { code: "INVALID_MONEY_REQUEST" } } });
    expect(await a.snapshot()).toBe(beforeA);
  });
});
