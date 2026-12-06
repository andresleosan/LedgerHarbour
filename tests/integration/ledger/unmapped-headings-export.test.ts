import { describe, expect, it } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { listHeadings, resolveDefaultHeadingRepository } from "../../../src/modules/accounting/heading-service";
import { buildYearExport } from "../../../src/modules/accounting/export-service";
import { resolveDefaultMoneyRepository } from "../../../src/modules/accounting/money-repository";
import { createFinancialYear, createMoneyAccount, createMovement } from "../../../src/modules/accounting/money-service";
import { importTemplate, resolveDefaultTemplateRepository } from "../../../src/modules/accounting/template-service";
import { mapHeading } from "../../../src/modules/ledger/chart-service";
import { ledgerDepsFrom } from "../../../src/modules/ledger/ledger-deps";
import { trialBalance } from "../../../src/modules/ledger/ledger-service";
import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { defaultOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import { SYNTHETIC_SHEETS, buildSyntheticTemplate } from "../../fixtures/workbook/synthetic-template";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const owner: AuthIdentity = { provider: "firebase", providerUserId: "ledger-led6", email: "ledger-led6@example.com", displayName: "Owner", emailVerified: true };

describe("headings an accountant's template brings (LED-6)", () => {
  it("are listed as unmapped by the trial balance while the workbook export still succeeds", async () => {
    const context = createPersistenceContext({ mode: "memory" });
    const deps = ledgerDepsFrom(context);
    const dependencies = { tenancyRepository: defaultOnboardingRepository, headings: resolveDefaultHeadingRepository(), templates: resolveDefaultTemplateRepository(), money: resolveDefaultMoneyRepository(), storage: context.storage, ledger: context.ledgerStore };
    const business = await createApprovedBusiness(defaultOnboardingRepository, `Led6 ${Date.now()}`, owner);
    await importTemplate(business.id, { name: "Accounts.xlsx", mimeType: XLSX, data: new Uint8Array(await buildSyntheticTemplate()) }, owner, dependencies);
    const headings = await listHeadings(business.id, owner, dependencies);
    const sales = headings.find((heading) => heading.displayName.trim() === "Sales")!;
    const year = await createFinancialYear(business.id, { startDate: "2026-04-06", endDate: "2027-04-05" }, owner, dependencies);
    const bank = await createMoneyAccount(business.id, { name: "Bank", kind: "bank", sheetName: SYNTHETIC_SHEETS.main }, owner, dependencies);
    await createMovement(business.id, { accountId: bank.id, date: "2026-05-01", narrative: "Takings", headingId: sales.id, amount: "10.00" }, owner, dependencies);

    const before = await trialBalance(business.id, { to: "2027-04-05" }, owner, deps);
    expect(before.unmappedHeadings.map((heading) => heading.id)).toContain(sales.id);
    expect(before.unmappedHeadings.length).toBe(headings.filter((heading) => heading.isActive && heading.blockedReason === null).length);

    const built = await buildYearExport(business.id, year.id, owner, dependencies);
    expect(built.report.blocked).toBe(false);
    expect(built.bytes).not.toBeNull();

    await mapHeading(business.id, sales.id, "income.sales", owner, deps);
    const after = await trialBalance(business.id, { to: "2027-04-05" }, owner, deps);
    expect(after.unmappedHeadings.map((heading) => heading.id)).not.toContain(sales.id);
  }, 60_000);
});
