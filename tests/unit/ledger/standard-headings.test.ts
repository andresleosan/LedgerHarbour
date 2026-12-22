import { describe, expect, it } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { HEADING_ERROR_CODES, HeadingError, importHeadings, isStandardHeading, resolveDefaultHeadingRepository } from "../../../src/modules/accounting/heading-service";
import { resolveDefaultMoneyRepository } from "../../../src/modules/accounting/money-repository";
import { createFinancialYear, createMoneyAccount, createMovement } from "../../../src/modules/accounting/money-service";
import { importTemplate, resolveDefaultTemplateRepository } from "../../../src/modules/accounting/template-service";
import { addAccount, mapHeading, renameAccount } from "../../../src/modules/ledger/chart-service";
import { ledgerDepsFrom } from "../../../src/modules/ledger/ledger-deps";
import { handleLedgerEvent } from "../../../src/modules/ledger/ledger-posting";
import { standardAccount } from "../../../src/modules/ledger/account-seed";
import { addExpenseCategory, ensureStandardHeadings } from "../../../src/modules/ledger/standard-headings";
import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { overrideEventHandlers } from "../../../src/modules/registry/contract";
import { defaultOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import type { UserId } from "../../../src/modules/tenancy/types";
import { buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const identity = (name: string): AuthIdentity => ({ provider: "firebase", providerUserId: `standard-${name}`, email: `standard-${name}@example.com`, displayName: name, emailVerified: true });
const owner = identity("owner");

const STANDARD_KEYS = [
  "income.sales", "income.refunds", "income.other", "cos.purchases",
  "expense.motor_fuel", "expense.motor_maintenance", "expense.motor_insurance", "expense.travel", "expense.wages",
  "expense.employer_contributions", "expense.professional_fees", "expense.leases", "expense.bank_charges", "expense.office",
  "expense.premises", "expense.repairs", "expense.plant_loan_interest", "expense.other", "expense.payment_fees", "expense.loan_interest",
];

async function world() {
  const context = createPersistenceContext({ mode: "memory" });
  const deps = ledgerDepsFrom(context);
  const dependencies = { tenancyRepository: defaultOnboardingRepository, headings: resolveDefaultHeadingRepository(), templates: resolveDefaultTemplateRepository(), money: resolveDefaultMoneyRepository(), storage: context.storage, ledger: context.ledgerStore };
  const business = await createApprovedBusiness(defaultOnboardingRepository, `Standard ${Date.now()} ${Math.random()}`, owner);
  return { deps, dependencies, business, context };
}

describe("a category added while filing an invoice", () => {
  it("becomes an expense category ready to choose, once, even in a business that had none", async () => {
    const { deps, business } = await world();
    const added = await addExpenseCategory(business.id, "  Building   materials ", "en", owner, deps);
    expect(added).toMatchObject({ displayName: "Building materials", group: "expenses", isActive: true, blockedReason: null });
    expect((await deps.repository.listHeadingMap(business.id)).get(added.id)).toBe(added.templateValue);
    await expect(addExpenseCategory(business.id, "building materials", "en", owner, deps)).resolves.toMatchObject({ id: added.id });
    await expect(addExpenseCategory(business.id, " ", "en", owner, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
    await expect(addExpenseCategory(business.id, "Theirs", "en", identity("stranger"), deps)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  });

  it("takes a spare column of a workbook, so the export still fits, and says when none is left", async () => {
    const { deps, dependencies, business } = await world();
    const column = (position: number, templateValue: string) => ({ position, templateValue, valueType: "text" as const, group: "expenses" as const, order: position, blockedReason: null });
    await importHeadings(business.id, [column(1, "Rent"), column(2, "41")], owner, dependencies);
    const spare = (await deps.headings.listByBusinessId(business.id)).find((heading) => heading.position === 2)!;
    expect(spare.isActive).toBe(false);
    await expect(addExpenseCategory(business.id, "Materials", "en", owner, deps)).resolves.toMatchObject({ id: spare.id, displayName: "Materials", isActive: true });
    await expect(addExpenseCategory(business.id, "Tools", "en", owner, deps)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("standard categories for a business without a workbook", () => {
  it("creates one active heading per income, cost of sales and expense account, mapped to it", async () => {
    const { deps, business } = await world();
    await expect(ensureStandardHeadings(business.id, "en", owner, deps)).resolves.toEqual({ created: STANDARD_KEYS.length });
    const headings = await deps.headings.listByBusinessId(business.id);
    const map = await deps.repository.listHeadingMap(business.id);
    expect(headings.map((heading) => heading.templateValue).sort()).toEqual([...STANDARD_KEYS].sort());
    for (const heading of headings) {
      expect(heading).toMatchObject({ isActive: true, blockedReason: null, valueType: "number" });
      expect(isStandardHeading(heading)).toBe(true);
      expect(map.get(heading.id)).toBe(heading.templateValue);
    }
    expect(headings.find((heading) => heading.templateValue === "expense.bank_charges")).toMatchObject({ displayName: "Bank and financial charges", group: "expenses" });
    expect(headings.find((heading) => heading.templateValue === "income.sales")).toMatchObject({ displayName: "Sales", group: "income" });
    expect(headings.find((heading) => heading.templateValue === "cos.purchases")).toMatchObject({ group: "cost_of_sales" });
  });

  it("loses a race on the unique position quietly: the winner's set stands, mapped, and only the winner writes the audit event", async () => {
    const { deps, business } = await world();
    const real = deps.headings;
    // Postgres: both requests saw no headings; the other one commits first and this insert hits the unique position.
    const loser = {
      ...deps,
      headings: Object.assign(Object.create(real) as typeof real, {
        create: async () => { throw new HeadingError(HEADING_ERROR_CODES.HEADING_REPOSITORY_CONFLICT); },
        transaction: async <T>(operation: () => Promise<T>) => {
          try { return await real.transaction(operation); } catch (error) { await ensureStandardHeadings(business.id, "en", owner, deps); throw error; }
        },
      }),
    };
    await expect(ensureStandardHeadings(business.id, "en", owner, loser)).resolves.toEqual({ created: 0 });
    const headings = await real.listByBusinessId(business.id);
    const map = await deps.repository.listHeadingMap(business.id);
    expect(headings).toHaveLength(STANDARD_KEYS.length);
    for (const heading of headings) expect(map.get(heading.id)).toBe(heading.templateValue);
    const events = (await deps.tenancy.listAuditEvents(business.id)).filter((event) => event.type === "standard_headings_created");
    expect(events).toHaveLength(1);
  });

  it("fails when creating the categories fails and no other request made them", async () => {
    const { deps, business } = await world();
    const broken = { ...deps, headings: Object.assign(Object.create(deps.headings) as typeof deps.headings, { create: async () => { throw new Error("disk full"); } }) };
    await expect(ensureStandardHeadings(business.id, "en", owner, broken)).rejects.toThrow("disk full");
    expect(await deps.headings.listByBusinessId(business.id)).toEqual([]);
  });

  it("leaves out stock, depreciation, bad debts and goods taken for own use", async () => {
    const { deps, business } = await world();
    await ensureStandardHeadings(business.id, "en", owner, deps);
    const keys = (await deps.headings.listByBusinessId(business.id)).map((heading) => heading.templateValue);
    for (const excluded of ["cos.opening_stock", "cos.closing_stock", "expense.depreciation", "expense.bad_debts", "income.own_use_goods"]) expect(keys).not.toContain(excluded);
    for (const key of keys) expect(["income", "cost_of_sales", "expense"]).toContain(standardAccount(key)?.type);
  });

  it("names them in Spanish and keeps a renamed chart name", async () => {
    const { deps, business } = await world();
    await renameAccount(business.id, "expense.premises", "Rent", owner, deps);
    await ensureStandardHeadings(business.id, "es", owner, deps);
    const headings = await deps.headings.listByBusinessId(business.id);
    expect(headings.find((heading) => heading.templateValue === "expense.bank_charges")?.displayName).toBe("Comisiones y gastos del banco");
    expect(headings.find((heading) => heading.templateValue === "expense.premises")?.displayName).toBe("Rent");
  });

  it("does nothing when the business has headings", async () => {
    const { deps, business } = await world();
    await importHeadings(business.id, [{ position: 1, templateValue: "Sales", valueType: "text", group: "income", order: 1, blockedReason: null }], owner, { tenancyRepository: defaultOnboardingRepository, headings: deps.headings });
    await expect(ensureStandardHeadings(business.id, "en", owner, deps)).resolves.toEqual({ created: 0 });
    expect(await deps.headings.listByBusinessId(business.id)).toHaveLength(1);
  });

  it("maps a standard category that was left unmapped", async () => {
    const { deps, business } = await world();
    await ensureStandardHeadings(business.id, "en", owner, deps);
    const charges = (await deps.headings.listByBusinessId(business.id)).find((heading) => heading.templateValue === "expense.bank_charges")!;
    await deps.repository.setHeadingAccount(business.id, charges.id, null);
    await expect(ensureStandardHeadings(business.id, "en", owner, deps)).resolves.toEqual({ created: 0 });
    expect((await deps.repository.listHeadingMap(business.id)).get(charges.id)).toBe("expense.bank_charges");
  });

  it("a workbook uploaded later leaves standard categories and their movements alone", async () => {
    const { deps, dependencies, business } = await world();
    await ensureStandardHeadings(business.id, "en", owner, deps);
    const charges = (await deps.headings.listByBusinessId(business.id)).find((heading) => heading.templateValue === "expense.bank_charges")!;
    const year = await createFinancialYear(business.id, { startDate: "2026-04-06", endDate: "2027-04-05" }, owner, dependencies);
    const bank = await createMoneyAccount(business.id, { name: "Bank", kind: "bank" }, owner, dependencies);
    const fee = await createMovement(business.id, { accountId: bank.id, date: "2026-05-01", narrative: "Monthly fee", headingId: charges.id, amount: "-5.00" }, owner, dependencies);

    await importTemplate(business.id, { name: "Accounts.xlsx", mimeType: XLSX, data: new Uint8Array(await buildSyntheticTemplate()) }, owner, dependencies);

    const after = await deps.headings.findById(charges.id, business.id);
    expect(after).toMatchObject({ position: charges.position, templateValue: "expense.bank_charges", displayName: charges.displayName, isActive: true, blockedReason: null, group: "expenses" });
    expect((await deps.repository.listHeadingMap(business.id)).get(charges.id)).toBe("expense.bank_charges");
    expect((await dependencies.money.listMovements(business.id, year.id)).find((movement) => movement.id === fee.id)?.headingId).toBe(charges.id);
    expect((await deps.headings.listByBusinessId(business.id)).some((heading) => !isStandardHeading(heading))).toBe(true);
  }, 60_000);

  it("a read-only member cannot create the standard categories", async () => {
    const { deps, business } = await world();
    const viewer = identity(`viewer-${Math.random()}`);
    const userId = await defaultOnboardingRepository.upsertUser(viewer) as UserId;
    await defaultOnboardingRepository.createMembership({ membershipId: `membership-${userId}`, userId, businessId: business.id, role: "viewer" as never, isActive: true, status: "active" } as never);
    await expect(ensureStandardHeadings(business.id, "en", viewer, deps)).rejects.toMatchObject({ name: "LedgerServiceError" });
    expect(await deps.headings.listByBusinessId(business.id)).toEqual([]);
  });

  it("a category the owner adds under a standard one can be chosen when sorting: mapped to it, listed after its parent, and what is sorted into it lands on it", async () => {
    const { deps, business, context } = await world();
    await ensureStandardHeadings(business.id, "en", owner, deps);
    const before = await deps.headings.listByBusinessId(business.id);
    const added = await addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, deps);
    const headings = await deps.headings.listByBusinessId(business.id);
    const office = headings.find((heading) => heading.templateValue === "expense.office")!;
    const coffee = headings.find((heading) => heading.templateValue === added.key);
    expect(coffee).toMatchObject({ displayName: "Coffee", group: "expenses", valueType: "number", isActive: true, blockedReason: null, sortOrder: office.sortOrder });
    expect(coffee!.position).toBe(Math.max(...before.map((heading) => heading.position)) + 1);
    expect(headings.indexOf(coffee!)).toBe(headings.indexOf(office) + 1);
    expect((await deps.repository.listHeadingMap(business.id)).get(coffee!.id)).toBe(added.key);

    const moneyDeps = { tenancyRepository: context.tenancyRepository, money: context.moneyRepository, headings: context.headingRepository, templates: context.templateRepository, ledger: context.ledgerStore };
    overrideEventHandlers([async (event) => handleLedgerEvent(deps, event)]);
    try {
      await createFinancialYear(business.id, { startDate: "2026-04-06", endDate: "2027-04-05" }, owner, moneyDeps);
      const bank = await createMoneyAccount(business.id, { name: "Bank", kind: "bank" }, owner, moneyDeps);
      await createMovement(business.id, { accountId: bank.id, date: "2026-05-01", narrative: "Beans", headingId: coffee!.id, amount: "-4.50" }, owner, moneyDeps);
    } finally {
      overrideEventHandlers(null);
    }
    expect((await deps.ledger.balances(business.id, { to: "2027-04-05" })).get(added.key)).toBe(450);
  });

  it("a category added in a business with only the workbook's headings creates no heading", async () => {
    const { deps, business } = await world();
    await importHeadings(business.id, [{ position: 1, templateValue: "Sales", valueType: "text", group: "income", order: 1, blockedReason: null }], owner, { tenancyRepository: defaultOnboardingRepository, headings: deps.headings });
    await addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, deps);
    expect(await deps.headings.listByBusinessId(business.id)).toHaveLength(1);
  });

  it("a category under one never chosen for a payment, or under a balance-sheet account, creates no heading", async () => {
    const { deps, business } = await world();
    await ensureStandardHeadings(business.id, "en", owner, deps);
    const before = (await deps.headings.listByBusinessId(business.id)).length;
    await addAccount(business.id, { name: "Van wear", parentKey: "expense.depreciation" }, owner, deps);
    const asset = (await deps.repository.listAccounts(business.id)).find((account) => account.type === "asset" && account.isActive && !account.key.startsWith("bank:"))!;
    await addAccount(business.id, { name: "Laptop", parentKey: asset.key }, owner, deps);
    expect(await deps.headings.listByBusinessId(business.id)).toHaveLength(before);
  });

  it("two requests at once with the same name make one category with one heading", async () => {
    const { deps, business } = await world();
    await ensureStandardHeadings(business.id, "en", owner, deps);
    const results = await Promise.allSettled([
      addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, deps),
      addAccount(business.id, { name: "coffee", parentKey: "expense.office" }, owner, deps),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({ reason: { name: "LedgerServiceError", code: "CONFLICT" } });
    expect((await deps.repository.listAccounts(business.id)).filter((account) => account.name.toLowerCase() === "coffee")).toHaveLength(1);
    expect((await deps.headings.listByBusinessId(business.id)).filter((heading) => heading.displayName.toLowerCase() === "coffee")).toHaveLength(1);
  });

  it("loses a race on the heading position quietly: it rolls back, tries again and makes the category once", async () => {
    const { deps, business } = await world();
    await ensureStandardHeadings(business.id, "en", owner, deps);
    const real = deps.headings;
    let lost = false;
    // Postgres: another request took the same position first; this insert hits the unique position and the transaction rolls back.
    const loser = {
      ...deps,
      headings: Object.assign(Object.create(real) as typeof real, {
        create: async (heading: Parameters<typeof real.create>[0]) => {
          if (!lost) { lost = true; throw new HeadingError(HEADING_ERROR_CODES.HEADING_REPOSITORY_CONFLICT); }
          return real.create(heading);
        },
      }),
    };
    const added = await addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, loser);
    expect(lost).toBe(true);
    const coffee = (await real.listByBusinessId(business.id)).filter((heading) => heading.templateValue === added.key);
    expect(coffee).toHaveLength(1);
    expect((await deps.repository.listHeadingMap(business.id)).get(coffee[0]!.id)).toBe(added.key);
    expect((await deps.tenancy.listAuditEvents(business.id)).filter((event) => event.type === "ledger_account_added")).toHaveLength(1);
  });

  it("own categories added before the standard ones become categories too, except under one never chosen for a payment", async () => {
    const { deps, business } = await world();
    const coffee = await addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, deps);
    const wear = await addAccount(business.id, { name: "Van wear", parentKey: "expense.depreciation" }, owner, deps);
    await ensureStandardHeadings(business.id, "en", owner, deps);
    const keys = (await deps.headings.listByBusinessId(business.id)).map((heading) => heading.templateValue);
    expect(keys).toContain(coffee.key);
    expect(keys).not.toContain(wear.key);
  });

  it("renaming a standard or own category renames it where it is chosen when sorting; a workbook heading connected to it keeps its name", async () => {
    const { deps, business } = await world();
    await ensureStandardHeadings(business.id, "es", owner, deps);
    const coffee = await addAccount(business.id, { name: "Café", parentKey: "expense.office" }, owner, deps);
    await importHeadings(business.id, [{ position: 1, templateValue: "Stationery", valueType: "text", group: "expenses", order: 1, blockedReason: null }], owner, { tenancyRepository: defaultOnboardingRepository, headings: deps.headings });
    const stationery = (await deps.headings.listByBusinessId(business.id)).find((heading) => heading.templateValue === "Stationery")!;
    await mapHeading(business.id, stationery.id, "expense.office", owner, deps);

    await renameAccount(business.id, "expense.office", "Oficina", owner, deps);
    await renameAccount(business.id, coffee.key, "Café y té", owner, deps);
    const byValue = new Map((await deps.headings.listByBusinessId(business.id)).map((heading) => [heading.templateValue, heading.displayName]));
    expect(byValue.get("expense.office")).toBe("Oficina");
    expect(byValue.get(coffee.key)).toBe("Café y té");
    expect(byValue.get("Stationery")).toBe("Stationery");
  });

  it("a rename to a name another category has changes neither name", async () => {
    const { deps, business } = await world();
    await ensureStandardHeadings(business.id, "en", owner, deps);
    await addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, deps);
    const office = (await deps.headings.listByBusinessId(business.id)).find((heading) => heading.templateValue === "expense.office")!;
    await expect(renameAccount(business.id, "expense.office", "coffee", owner, deps)).rejects.toMatchObject({ code: "CONFLICT" });
    expect((await deps.headings.findById(office.id, business.id))?.displayName).toBe(office.displayName);
    expect((await deps.repository.findAccount(business.id, "expense.office"))?.name).not.toBe("coffee");
  });
});
