import { describe, expect, it } from "vitest";

import { buildPack } from "../../../src/modules/filings/pack";
import { saveFilingInput } from "../../../src/modules/filings/inputs";
import { class2Deductible, SELF_EMPLOYMENT_BOXES } from "../../../src/modules/filings/kinds/self-employment";
import { splitProfit } from "../../../src/modules/filings/kinds/partnership";
import { CONTROL, SYSTEM } from "../../../src/modules/ledger/standard-chart";
import { extractPdfText } from "../../../src/modules/pdf/extract-text";
import { saveProfileAnswers } from "../../../src/modules/profile/service";
import { taxBridge } from "../../../src/modules/yearend/tax-bridge";
import { profileDepsFor } from "../../helpers/synthetic/profile";
import { filingHarness, MODES, type FilingHarness } from "../../helpers/synthetic/filings";
import { cr, dr, TEST_CHART } from "../../helpers/synthetic/yearend";

async function soleTraderYear(h: FilingHarness) {
  h.deps.yearEnd.chart = { listAccounts: async () => TEST_CHART, accountForHeading: async () => null };
  await saveProfileAnswers(h.businessId, { identifiers: { tin: "TIN-1122334" } }, h.ownerId, profileDepsFor(h.persistence));
  const bank = `bank:${h.bankAccountId}`;
  const post = (id: string, date: string, lines: ReturnType<typeof dr>[]) => h.ledger.post({ businessId: h.businessId, sourceKind: "adjustment", sourceId: id, date, narrative: id, lines });
  await post("sales", "2026-05-01", [dr(bank, 5_000_000), cr(SYSTEM.sales, 5_000_000)]);
  await post("purchases", "2026-05-02", [dr(SYSTEM.purchases, 1_000_000), cr(bank, 1_000_000)]);
  await post("opening-stock", "2026-01-01", [dr(SYSTEM.openingStock, 200_000), cr(CONTROL.stock, 200_000)]);
  await post("closing-stock", "2026-12-31", [dr(CONTROL.stock, 300_000), cr(SYSTEM.closingStock, 300_000)]);
  await post("fuel", "2026-06-01", [dr("expense.motor_fuel", 100_000), cr(bank, 100_000)]);
  await post("wages", "2026-06-02", [dr(SYSTEM.wages, 400_000), cr(bank, 400_000)]);
  await post("office", "2026-06-03", [dr("expense.office", 50_000), cr(bank, 50_000)]);
  await post("fine", "2026-06-04", [dr("expense.fines", 20_000), cr(bank, 20_000)]);
  await post("own-use", "2026-12-30", [dr(CONTROL.ownerDrawings, 30_000), cr(SYSTEM.ownUseGoods, 30_000)]);
}

const box = (figures: Array<{ key: string; value: unknown }>, number: number) => figures.find((figure) => figure.key === `box${number}`)?.value;

for (const [name, create] of MODES) {
  describe(`self-employment pack: ${name}`, () => {
    it("lists the 30 boxes in form order, each expense box the sum of its accounts, and taxable profit equal to the year-end bridge", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await soleTraderYear(h);
        const pack = await buildPack(h.businessId, "self_employment", "2026", h.ownerId, h.deps);
        const boxes = pack.figures.filter((figure) => /^box\d+$/.test(figure.key));
        expect(boxes.map((figure) => figure.key)).toEqual(SELF_EMPLOYMENT_BOXES.map(({ box }) => `box${box}`));
        expect(boxes).toHaveLength(30);
        expect([1, 2, 3, 4, 5, 6, 10, 15, 19, 22, 23, 24, 25, 26, 27, 28, 29, 30].map((number) => box(pack.figures, number)))
          .toEqual([5_000_000, 200_000, 1_000_000, 300_000, 900_000, 100_000, 400_000, 50_000, 20_000, 0, 570_000, 3_530_000, 30_000, 3_560_000, 0, 3_580_000, 0, 3_580_000]);
        const bridge = await taxBridge(h.deps.yearEnd, h.businessId, h.yearId);
        expect(box(pack.figures, 30)).toBe(bridge.taxableProfitPence);
        expect(pack.financialYearId).toBe(h.yearId);
        const text = extractPdfText(pack.pdf!);
        expect(text.indexOf("Box 1:")).toBeLessThan(text.indexOf("Box 30:"));
        expect(text).toContain("TIN-1122334");
        expect(JSON.stringify(pack.figures)).not.toContain("TIN-1122334");
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("takes the deductible share of Class 2 from the rule rows: 52% of the standard band plus all of the additional band", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await soleTraderYear(h);
        await saveFilingInput(h.businessId, h.yearId, "class2_contributions", { standardPence: 900_000, additionalPence: 60_000 }, h.ownerId, h.deps);
        const pack = await buildPack(h.businessId, "self_employment", "2026", h.ownerId, h.deps);
        expect([20, 21, 22, 23, 30].map((number) => box(pack.figures, number))).toEqual([468_000, 60_000, 528_000, 1_098_000, 3_052_000]);
        expect(pack.ruleRows.map((rule) => rule.name)).toContain("contributions.class2_deductible_share");
        await expect(class2Deductible({ standardPence: 1_001, additionalPence: 0 }, "2026-12-31")).resolves.toEqual({ box20: 521, box21: 0, box22: 521 });
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("lists the payment dates with the owner's own assessment figures and estimates nothing", async () => {
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await saveFilingInput(h.businessId, h.yearId, "assessment", { firstPaymentPence: 250_000, secondPaymentPence: 250_000 }, h.ownerId, h.deps);
        const pack = await buildPack(h.businessId, "sole_trader_payments", "2026", h.ownerId, h.deps);
        const get = (key: string) => pack.figures.find((figure) => figure.key === key)?.value;
        expect([get("first_date"), get("second_date"), get("balance_date"), get("first_amount"), get("balance_amount")]).toEqual(["2026-11-30", "2027-05-31", "2027-11-30", 250_000, null]);
        expect(pack.payByDate).toBe("2027-05-31");
        expect(pack.payPence).toBe(250_000);
        expect(extractPdfText(pack.pdf!)).toContain("not entered");
      } finally {
        await mode.close();
      }
    }, 90_000);

    it("shares a partnership's profit to the penny by the agreed shares", async () => {
      expect(splitProfit(10_001, [5_000, 5_000])).toEqual([5_001, 5_000]);
      expect(splitProfit(1_000, [3_333, 3_333, 3_334])).toEqual([333, 333, 334]);
      const mode = await create();
      try {
        const h = await filingHarness("S1", mode);
        await soleTraderYear(h);
        await saveFilingInput(h.businessId, h.yearId, "partners", { partners: [{ name: "Partner A", shareBasisPoints: 6_000 }, { name: "Partner B", shareBasisPoints: 4_000 }] }, h.ownerId, h.deps);
        const pack = await buildPack(h.businessId, "partnership", "2026", h.ownerId, h.deps);
        const get = (key: string) => pack.figures.find((figure) => figure.key === key)?.value;
        expect([get("partnership_profit"), get("partner1_profit"), get("partner2_profit")]).toEqual([3_560_000, 2_136_000, 1_424_000]);
      } finally {
        await mode.close();
      }
    }, 90_000);
  });
}
