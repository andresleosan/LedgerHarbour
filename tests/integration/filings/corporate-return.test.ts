import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { saveFilingInput } from "../../../src/modules/filings/inputs";
import { CORPORATE_RETURN_INPUT_KEY, corporateReturnBuilder, wholePounds, type CorporateReturnInput } from "../../../src/modules/filings/kinds/corporate-return";
import { OFFICIAL_URLS } from "../../../src/modules/filings/kinds/official-urls";
import { dateText } from "../../../src/modules/filings/layout";
import { buildPack } from "../../../src/modules/filings/pack";
import { CONTROL, SYSTEM } from "../../../src/modules/ledger/standard-chart";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { listObligationPeriods, saveProfileAnswers } from "../../../src/modules/profile/service";
import { profitAndLoss } from "../../../src/modules/reports";
import { taxBridge } from "../../../src/modules/yearend/tax-bridge";
import { cr, dr } from "../../helpers/synthetic/yearend";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";
import { profileDepsFor } from "../../helpers/synthetic/profile";

const flat = (text: string) => text.replace(/\s+/g, " ");

function seamDeps(h: FilingHarness) {
  return { ...h.deps, builders: { corporate_return: corporateReturnBuilder } };
}

/** Pence that do not fall on whole pounds, so each rounding is visible. */
async function postYear(h: FilingHarness) {
  const post = (sourceId: string, date: string, lines: ReturnType<typeof dr>[]) => h.ledger.post({ businessId: h.businessId, sourceKind: "adjustment", sourceId, date, narrative: sourceId, lines });
  await post("r-shares", "2026-01-02", [dr(`bank:${h.bankAccountId}`, 500_000), cr(CONTROL.shareCapital, 500_000)]);
  await post("r-sale", "2026-03-01", [dr(`bank:${h.bankAccountId}`, 1_200_050), cr(SYSTEM.sales, 1_200_050)]);
  await post("r-cost", "2026-04-01", [dr("expense.office", 250_049), cr(CONTROL.tradeCreditors, 250_049)]);
  await post("r-depreciation", "2026-12-31", [dr(SYSTEM.depreciation, 33_333), cr(CONTROL.accumulatedDepreciation, 33_333)]);
}

async function addDocument(h: FilingHarness, businessId = h.businessId, uploaderId = h.ownerId): Promise<string> {
  const id = randomUUID();
  await h.deps.documents.create({
    id, businessId, uploaderId, privateObjectKey: `private/${id}`, originalFileName: "signed-accounts.pdf",
    originalMimeType: "application/pdf", originalSizeBytes: 10, checksum: `sum-${id}`, status: "uploaded", createdAt: new Date().toISOString(),
  });
  return id;
}

describe("whole pounds", () => {
  it("rounds half away from zero with integers and never returns minus zero", () => {
    expect([wholePounds(50), wholePounds(49), wholePounds(150), wholePounds(-50), wholePounds(-49), wholePounds(-150), wholePounds(0)]).toEqual([1, 0, 2, -1, 0, -2, 0]);
    expect(Object.is(wholePounds(-49), 0)).toBe(true);
  });
});

for (const [name, create] of MODES) {
  describe(`Corporate return worksheet: ${name}`, () => {
    it("lists the figures by name in whole pounds, offers None of the above on profile C1, and has the due date, link and attachments", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const deps = seamDeps(h);
        await postYear(h);
        const signed = await addDocument(h);
        const input: CorporateReturnInput = { sicCode: "SIC-TEST-1", signedAccountsDocumentId: signed };
        await saveFilingInput(h.businessId, h.yearId, CORPORATE_RETURN_INPUT_KEY, input, h.ownerId, h.deps);

        const pack = await buildPack(h.businessId, "corporate_return", "2026", h.ownerId, deps);
        const value = (key: string) => pack.figures.find((figure) => figure.key === key)?.value;
        expect(pack.figures.find((figure) => figure.key === "blockers")).toBeUndefined();
        expect(pack.financialYearId).toBe(h.yearId);
        expect(pack.officialUrl).toBe(OFFICIAL_URLS.companyReturn);
        expect(pack.payByDate).toBeNull();

        const pnl = await profitAndLoss(h.businessId, { from: "2026-01-01", to: "2026-12-31" }, { comparative: false, monthly: false }, h.deps.reports);
        const bridge = await taxBridge(h.deps.yearEnd, h.businessId, h.yearId);
        expect(bridge.accountingProfitPence).toBe(pnl.netProfit.current.pence);
        expect(bridge.accountingProfitPence).toBe(916_668);
        expect(value("sic_code")).toBe("SIC-TEST-1");
        expect(value("gross_turnover")).toBe(12_001);
        expect(value("accounting_profit")).toBe(9_167);
        expect(value("add_back_1")).toBe(333);
        expect(pack.figures.find((figure) => figure.key === "add_back_1")?.label).toContain("Depreciation");
        expect(value("capital_allowances")).toBe(0);
        expect(value("losses_brought_forward")).toBe(0);
        expect(value("taxable_profit")).toBe(9_500);
        expect(bridge.taxableProfitPence).toBe(950_001);
        for (const key of ["gross_turnover", "accounting_profit", "add_back_1", "capital_allowances", "losses_brought_forward", "taxable_profit"]) expect(pack.figures.find((figure) => figure.key === key)?.kind).toBe("pounds");
        expect(value("economic_substance")).toBe("None of the above");
        expect(value("signed_accounts")).toBe("Added");
        expect(value("computation")).toBe("Not added");
        expect(pack.evidenceIds).toContain(signed);

        const periods = await listObligationPeriods(h.businessId, { from: "2026-01-01", to: "2028-12-31" }, h.deps.profile);
        const due = periods.find((period) => period.kind === "corporate_return" && period.periodKey === "2026")!.dueDate;
        expect(due).toBe("2027-11-30");
        expect(value("return_due")).toBe(due);
        expect(pack.ruleRows.map((rule) => rule.name)).toEqual(expect.arrayContaining(["tax.corporate_return_due", "tax.company_standard_rate"]));
        expect(pack.ruleRows.every((rule) => rule.sourceUrl !== "" && rule.readOn !== "")).toBe(true);

        const text = flat(extractPdfText(pack.pdf!));
        for (const expected of ["None of the above", dateText(due), "SIC-TEST-1", "Gross turnover", "£12,001", "£9,167", "£9,500", "Signed accounts", "Added", "Tax computation (optional)", "Rates and limits used"]) expect(text).toContain(expected);
        // The PDF wraps a long address at its slashes.
        expect(text.replace(/ /g, "")).toContain(OFFICIAL_URLS.companyReturn);
        expect(text).not.toMatch(/Box|debit|credit|journal|nominal/i);
        expect(pack.figures.some((figure) => /box/i.test(figure.label))).toBe(false);
        expect(pack.csv).toContain("12001");

        expect((await buildPack(h.businessId, "corporate_return", "2026", h.ownerId, deps)).id).toBe(pack.id);
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("blocks approval without the SIC code and lists the signed accounts as still to add", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const deps = seamDeps(h);
        await postYear(h);
        const pack = await buildPack(h.businessId, "corporate_return", "2026", h.ownerId, deps);
        expect(String(pack.figures.find((figure) => figure.key === "blockers")?.value)).toContain("SIC");
        expect(pack.figures.find((figure) => figure.key === "signed_accounts")?.value).toBe("Still to add");
        expect(String(pack.figures.find((figure) => figure.key === "warnings")?.value)).toContain("still to add");
        const { approvePack } = await import("../../../src/modules/filings/pack");
        await expect(approvePack(h.businessId, pack.id, h.ownerId, deps)).rejects.toMatchObject({ code: "NOT_READY" });

        const other = await filingHarness("C1", mode);
        const foreign = await addDocument(other, other.businessId, other.ownerId);
        await saveFilingInput(h.businessId, h.yearId, CORPORATE_RETURN_INPUT_KEY, { sicCode: "SIC-TEST-1", signedAccountsDocumentId: foreign }, h.ownerId, h.deps);
        const refused = await buildPack(h.businessId, "corporate_return", "2026", h.ownerId, deps);
        expect(String(refused.figures.find((figure) => figure.key === "blockers")?.value)).toContain("signed accounts document");
        expect(refused.figures.find((figure) => figure.key === "signed_accounts")?.value).toBe("Still to add");
        expect(refused.evidenceIds).not.toContain(foreign);
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("adds a blocker when the activity is not covered by the none-of-the-above answer", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const deps = seamDeps(h);
        await postYear(h);
        await saveFilingInput(h.businessId, h.yearId, CORPORATE_RETURN_INPUT_KEY, { sicCode: "SIC-TEST-1" }, h.ownerId, h.deps);
        await saveProfileAnswers(h.businessId, { answers: [{ key: "company_activity", value: "financial_services", effectiveFrom: "2026-06-01" }] }, h.ownerId, profileDepsFor(h.persistence));
        const pack = await buildPack(h.businessId, "corporate_return", "2026", h.ownerId, deps);
        expect(String(pack.figures.find((figure) => figure.key === "blockers")?.value)).toContain("This business is not covered by the none-of-the-above answer");
        expect(pack.figures.find((figure) => figure.key === "economic_substance")?.value).not.toBe("None of the above");
        expect(flat(extractPdfText(pack.pdf!))).not.toContain("offers \"None of the above\"");
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("refuses a period without a year and a business that is not a company", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        await expect(buildPack(h.businessId, "corporate_return", "2031", h.ownerId, seamDeps(h))).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        await expect(buildPack(h.businessId, "corporate_return", "2026-Q4", h.ownerId, seamDeps(h))).rejects.toMatchObject({ code: "INVALID_REQUEST" });
        const trader = await filingHarness("S1", mode);
        await expect(buildPack(trader.businessId, "corporate_return", "2026", trader.ownerId, seamDeps(trader))).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      } finally {
        await mode.close();
      }
    }, 120_000);
  });
}
