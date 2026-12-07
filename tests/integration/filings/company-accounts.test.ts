import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { recordDistribution } from "../../../src/modules/filings/distributions";
import { saveFilingInput } from "../../../src/modules/filings/inputs";
import { COMPANY_ACCOUNTS_INPUT_KEY, companyAccountsBuilder, type CompanyAccountsInput } from "../../../src/modules/filings/kinds/company-accounts";
import { moneyText, dateText } from "../../../src/modules/filings/layout";
import { buildPack } from "../../../src/modules/filings/pack";
import { CONTROL, SYSTEM } from "../../../src/modules/ledger/standard-chart";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { listObligationPeriods } from "../../../src/modules/profile/service";
import { balanceSheet } from "../../../src/modules/reports";
import { createAsset } from "../../../src/modules/yearend/assets";
import { cr, dr } from "../../helpers/synthetic/yearend";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";

const flat = (text: string) => text.replace(/\s+/g, " ");
const DIRECTOR = "Jane Example";
const PRINCIPLES = "The directors prepared these accounts on the going concern basis, as they describe in their own words.";
const INPUT: CompanyAccountsInput = { signingDirector: DIRECTOR, approvalDate: "2027-03-15", accountingPrinciples: PRINCIPLES };

function seamDeps(h: FilingHarness) {
  return { ...h.deps, builders: { company_accounts: companyAccountsBuilder } };
}

/** Last year (2025) and this year (2026): every section total of the 2026 sheet differs from the others. */
async function postTwoYears(h: FilingHarness) {
  const bank = `bank:${h.bankAccountId}`;
  const post = (sourceId: string, date: string, lines: ReturnType<typeof dr>[]) => h.ledger.post({ businessId: h.businessId, sourceKind: "adjustment", sourceId, date, narrative: sourceId, lines });
  await post("c-2025-shares", "2025-06-01", [dr(bank, 500_000), cr(CONTROL.shareCapital, 500_000)]);
  await post("c-2025-loan", "2025-09-01", [dr(bank, 120_000), cr(CONTROL.directorLoan, 120_000)]);
  await post("c-2025-sale", "2025-10-01", [dr(bank, 300_000), cr(SYSTEM.sales, 300_000)]);
  await post("c-2025-cost", "2025-11-01", [dr("expense.office", 80_000), cr(bank, 80_000)]);
  await post("c-2026-sale", "2026-03-01", [dr(bank, 1_200_000), cr(SYSTEM.sales, 1_200_000)]);
  await post("c-2026-cost", "2026-04-01", [dr("expense.office", 250_000), cr(CONTROL.tradeCreditors, 250_000)]);
  await post("c-2026-loan-in", "2026-05-01", [dr(bank, 70_000), cr(CONTROL.directorLoan, 70_000)]);
  await post("c-2026-loan-out", "2026-08-01", [dr(CONTROL.directorLoan, 20_000), cr(bank, 20_000)]);
  await post("c-2026-van", "2026-02-01", [dr(CONTROL.fixedAssets, 120_000), cr(bank, 120_000)]);
  await createAsset(h.deps.yearEnd, h.businessId, { description: "Delivery van", acquiredOn: "2026-02-01", costPence: 120_000 });
  const now = new Date().toISOString();
  await h.persistence.moneyRepository.createYear({ id: randomUUID(), businessId: h.businessId, startDate: "2025-01-01", endDate: "2025-12-31", status: "closed", createdAt: now, updatedAt: now });
}

for (const [name, create] of MODES) {
  describe(`Company accounts pack: ${name}`, () => {
    it("prints the approval, both statements and six notes with last year's column, tied to balanceSheet()", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const deps = seamDeps(h);
        const accounts = await h.deps.reports.chart.listAccounts(h.businessId);
        const typeOf = (key: string) => accounts.find((account) => account.key === key)?.type;
        expect([typeOf("share_capital"), typeOf("reserves"), typeOf("director_loan")]).toEqual(["equity", "equity", "liability"]);

        await postTwoYears(h);
        await saveFilingInput(h.businessId, h.yearId, COMPANY_ACCOUNTS_INPUT_KEY, INPUT, h.ownerId, h.deps);
        await recordDistribution(h.businessId, h.ownerId, { date: "2026-09-30", shareholderName: "Sam Sample", amountPence: 40_000 }, h.deps);
        await recordDistribution(h.businessId, h.ownerId, { date: "2025-12-20", shareholderName: "Sam Sample", amountPence: 15_000 }, h.deps);

        const pack = await buildPack(h.businessId, "company_accounts", "2026", h.ownerId, deps);
        expect(pack.status).toBe("draft");
        expect(pack.financialYearId).toBe(h.yearId);
        expect(pack.payByDate).toBeNull();
        expect(pack.payPence).toBeNull();
        expect(pack.figures.find((figure) => figure.key === "blockers")).toBeUndefined();

        const sheet = await balanceSheet(h.businessId, "2026-12-31", { comparative: true }, h.deps.reports);
        expect(sheet.check.balances).toBe(true);
        const [assets, liabilities, equity] = sheet.sections;
        expect([assets.current.pence, liabilities.current.pence, equity.current.pence]).toEqual([2_090_000, 420_000, 1_670_000]);
        expect([assets.comparative!.pence, liabilities.comparative!.pence, equity.comparative!.pence]).toEqual([840_000, 120_000, 720_000]);

        const figure = (key: string) => pack.figures.find((candidate) => candidate.key === key)?.value;
        expect(figure("total_assets")).toBe(assets.current.pence);
        expect(figure("net_assets")).toBe(sheet.netAssets.current.pence);
        expect(figure("turnover")).toBe(1_200_000);
        expect(figure("profit_for_year")).toBe(950_000);
        expect(figure("share_capital")).toBe(500_000);
        expect(figure("director_loan")).toBe(170_000);
        expect(figure("signing_director")).toBe(DIRECTOR);
        expect(figure("approval_date")).toBe("2027-03-15");

        const text = flat(extractPdfText(pack.pdf!));
        for (const expected of [
          "Directors' approval", dateText("2027-03-15"), DIRECTOR, "Profit and loss account", "Balance sheet",
          "Note 1: Accounting policies", "Note 2: Fixed assets", "Note 3: Money owed to suppliers and other short-term amounts", "Note 4: Share capital", "Note 5: Director's loan", "Note 6: Related party transactions",
          PRINCIPLES, "Delivery van", "Sam Sample", moneyText(40_000), moneyText(15_000),
          `Year ended ${dateText("2026-12-31")}`, `Year ended ${dateText("2025-12-31")}`,
          "upload the signed copy", "That signed copy is what you attach to the return",
        ]) expect(text).toContain(expected);
        // The totals of each section, this year and last year, are the ones balanceSheet() returns.
        for (const section of sheet.sections) {
          expect(text).toContain(moneyText(section.current.pence));
          expect(text).toContain(moneyText(section.comparative!.pence));
        }
        expect(text).toContain(moneyText(sheet.netAssets.current.pence));
        expect(text).toContain(moneyText(sheet.netAssets.comparative!.pence));
        // Last year's profit and the director's loan movement of both years.
        expect(text).toContain(moneyText(220_000));
        expect(text).toContain(moneyText(50_000));
        expect(text).toContain(moneyText(120_000));
        // The ten-month limit is the due date the obligation list gives.
        const periods = await listObligationPeriods(h.businessId, { from: "2026-01-01", to: "2028-12-31" }, h.deps.profile);
        const due = periods.find((period) => period.kind === "accounts_approval" && period.periodKey === "2026")!.dueDate;
        expect(due).toBe("2027-10-31");
        expect(figure("filing_limit")).toBe(due);
        expect(text).toContain(dateText(due));
        expect(pack.ruleRows.map((rule) => rule.name)).toContain("company.accounts_months_after_period_end");

        expect(text).not.toMatch(/debit|credit|journal|nominal/i);
        expect(pack.figures.map((candidate) => candidate.label).join(" ")).not.toMatch(/debit|credit|journal|nominal/i);
        expect(pack.csv).toContain("Balance sheet");

        const again = await buildPack(h.businessId, "company_accounts", "2026", h.ownerId, deps);
        expect(again.id).toBe(pack.id);
        expect(again.sha256).toBe(pack.sha256);
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("blocks approval while the signing director, date or principles are missing, and shows dashes in a first year", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const deps = seamDeps(h);
        await h.ledger.post({ businessId: h.businessId, sourceKind: "adjustment", sourceId: "first-shares", date: "2026-01-02", narrative: "Shares", lines: [dr(`bank:${h.bankAccountId}`, 100_000), cr(CONTROL.shareCapital, 100_000)] });

        const missing = await buildPack(h.businessId, "company_accounts", "2026", h.ownerId, deps);
        const blockers = String(missing.figures.find((figure) => figure.key === "blockers")?.value);
        expect(blockers).toContain("signing director");
        expect(blockers).toContain("approve the accounts");
        expect(blockers).toContain("accounting principles");
        const { approvePack } = await import("../../../src/modules/filings/pack");
        await expect(approvePack(h.businessId, missing.id, h.ownerId, deps)).rejects.toMatchObject({ code: "NOT_READY" });
        const text = flat(extractPdfText(missing.pdf!));
        expect(text).toContain("Directors' approval");
        expect(text).toContain("Not ready: The signing director is not recorded yet");
        expect(text).toMatch(/Share capital £1,000\.00 -/);

        await saveFilingInput(h.businessId, h.yearId, COMPANY_ACCOUNTS_INPUT_KEY, { ...INPUT, signingDirector: "  " }, h.ownerId, h.deps);
        const blank = await buildPack(h.businessId, "company_accounts", "2026", h.ownerId, deps);
        expect(String(blank.figures.find((figure) => figure.key === "blockers")?.value)).toContain("signing director");

        await saveFilingInput(h.businessId, h.yearId, COMPANY_ACCOUNTS_INPUT_KEY, INPUT, h.ownerId, h.deps);
        const ready = await buildPack(h.businessId, "company_accounts", "2026", h.ownerId, deps);
        expect(ready.figures.find((figure) => figure.key === "blockers")).toBeUndefined();
        expect(ready.id).toBe(missing.id);
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("refuses a period without a year and a business that is not a company", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const deps = seamDeps(h);
        await expect(buildPack(h.businessId, "company_accounts", "2031", h.ownerId, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(buildPack(h.businessId, "company_accounts", "2026-Q4", h.ownerId, deps)).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        const trader = await filingHarness("S1", mode);
        await expect(buildPack(trader.businessId, "company_accounts", "2026", trader.ownerId, seamDeps(trader))).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      } finally {
        await mode.close();
      }
    }, 120_000);
  });
}
