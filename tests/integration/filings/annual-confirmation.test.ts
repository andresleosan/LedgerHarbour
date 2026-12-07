import { describe, expect, it } from "vitest";

import { saveFilingInput } from "../../../src/modules/filings/inputs";
import { annualConfirmationBuilder, ANNUAL_CONFIRMATION_INPUT, type AnnualConfirmationInput } from "../../../src/modules/filings/kinds/annual-confirmation";
import { buildPack } from "../../../src/modules/filings/pack";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";

const details = (overrides: Partial<AnnualConfirmationInput> = {}): AnnualConfirmationInput => ({
  registeredOffice: "1 Invented Quay, Example Town",
  directors: ["Robin Placeholder", "Sam Invented"],
  secretary: "Pat Fictional",
  beneficialOwners: ["Robin Placeholder"],
  members: ["Robin Placeholder", "Sam Invented"],
  lastReviewedOn: "2026-12-20",
  ...overrides,
});

const withBuilder = (h: FilingHarness) => ({ ...h.deps, builders: { annual_confirmation: annualConfirmationBuilder } });
const build = (h: FilingHarness, key = "2027") => buildPack(h.businessId, "annual_confirmation", key, h.ownerId, withBuilder(h));
const value = (pack: Awaited<ReturnType<typeof build>>, key: string) => pack.figures.find((figure) => figure.key === key)?.value;

/** Share capital paid in during 2026, and more paid in after the year ended. */
async function postCapital(h: FilingHarness) {
  const bank = `bank:${h.bankAccountId}`;
  const post = (sourceId: string, date: string, pence: number) => h.ledger.post({
    businessId: h.businessId, sourceKind: "opening_position", sourceId, date, narrative: `Share capital ${sourceId}`,
    lines: [{ account: bank, debitPence: pence, creditPence: 0 }, { account: "share_capital", debitPence: 0, creditPence: pence }],
  });
  await post("capital-1", "2026-03-01", 100_000);
  await post("capital-2", "2027-01-05", 50_000);
}

for (const [name, create] of MODES) {
  describe(`annual confirmation pack: ${name}`, () => {
    it("shows the window, the fee from the rule row, the details to confirm and the share capital at the end of the previous year", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        await postCapital(h);
        await saveFilingInput(h.businessId, h.yearId, ANNUAL_CONFIRMATION_INPUT, details(), h.ownerId, h.deps);
        const pack = await build(h);

        expect(value(pack, "window_opens")).toBe("2027-01-01");
        expect(value(pack, "deadline")).toBe("2027-02-28");
        expect(value(pack, "fee")).toBe(22_200);
        expect(value(pack, "share_capital")).toBe(100_000);
        expect(value(pack, "books_to")).toBe("2026-12-31");
        expect(pack.payPence).toBe(22_200);
        expect(pack.payByDate).toBe("2027-02-28");
        expect(pack.ruleRows.map((rule) => rule.name)).toEqual(["company.annual_confirmation_window", "company.annual_confirmation_fee"]);
        expect(pack.ruleRows[1].value).toBe("222.00");
        expect(pack.officialUrl).toBe("https://www.jerseyfsc.org/registry/annual-confirmation/");
        expect(pack.financialYearId).toBe(h.yearId);
        expect(pack.figures.find((figure) => figure.key === "blockers")).toBeUndefined();

        const pdf = extractPdfText(pack.pdf!);
        for (const text of ["1 Invented Quay", "Robin Placeholder; Sam Invented", "Pat Fictional", "28 February 2027", "£222.00", "£1,000.00", "20 December 2026", "Beneficial owners and controllers"]) expect(pdf, text).toContain(text);
        expect(pdf).not.toContain("21 days");
        expect(pdf).not.toMatch(/\b21\b/);
        const lower = pdf.toLowerCase();
        for (const word of ["debit", "credit", "journal", "nominal"]) expect(lower, word).not.toContain(word);
      } finally {
        await mode.close();
      }
    }, 120_000);

    it("lists a blocker for each empty item and for details that were never entered", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("C1", mode);
        const never = await build(h);
        expect(String(value(never, "blockers"))).toContain("have not been entered");

        await saveFilingInput(h.businessId, h.yearId, ANNUAL_CONFIRMATION_INPUT, details({ registeredOffice: " ", directors: [], secretary: "", beneficialOwners: [], members: [], lastReviewedOn: "" }), h.ownerId, h.deps);
        const empty = await build(h);
        const blockers = String(value(empty, "blockers"));
        for (const text of ["registered office", "No director", "secretary", "No beneficial owner", "No member", "last reviewed"]) expect(blockers, text).toContain(text);
        expect(String(value(empty, "warnings"))).toContain("no share capital");

        // A calendar year before any financial year ended.
        const early = await build(h, "2026");
        expect(String(value(early, "blockers"))).toContain("No financial year ended before");
        expect(value(early, "fee")).toBe(22_000);
        await expect(build(h, "27")).rejects.toMatchObject({ code: "INVALID_REQUEST" });
      } finally {
        await mode.close();
      }
    }, 120_000);
  });
}
