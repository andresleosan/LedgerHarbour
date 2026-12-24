import { describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { LedgerError } from "../../../src/modules/ledger/contract";
import { CONTROL, SYSTEM } from "../../../src/modules/ledger/standard-chart";
import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { createOpeningItemSource, postOpeningPosition, savedOpeningPosition } from "../../../src/modules/yearend/opening-position";
import { createAsset, disposeAsset, postDepreciation, assetRegister } from "../../../src/modules/yearend/assets";
import { approveYear, openingPositionFor, reopenYear, yearSnapshot, hashSnapshot } from "../../../src/modules/yearend/close";
import { createYearEndCloseChecks } from "../../../src/modules/yearend/close-checks";
import { applyPrivateUse, businessShareFromMileage } from "../../../src/modules/yearend/private-use";
import { confirmApportionment, proposeYearApportionments, setCoverage } from "../../../src/modules/yearend/prepayments";
import { enterClosingStock, recordOwnUseOfGoods, stockPosition } from "../../../src/modules/yearend/stock";
import { runCapitalAllowances, taxBridge } from "../../../src/modules/yearend/tax-bridge";
import { confirmUnpaidLists, unpaidAt } from "../../../src/modules/yearend/unpaid";
import { YearEndError } from "../../../src/modules/yearend/types";
import { cr, dr, yearEndHarness, type YearEndHarness } from "../../helpers/synthetic/yearend";

type Create = () => Promise<{ persistence: PersistenceContext; close: () => Promise<void> }>;

const withHarness = async (create: Create, run: (h: YearEndHarness) => Promise<void>, overrides: Parameters<typeof yearEndHarness>[1] = {}) => {
  const { persistence, close } = await create();
  try {
    await run(await yearEndHarness(persistence, overrides));
  } finally {
    await close();
  }
};

/** Sets the general pool brought forward of the harness's year, as an opening position would. */
const setGeneralPool = (h: YearEndHarness, pence: number) =>
  h.persistence.yearEndRepository.savePool({ businessId: h.businessId, financialYearId: h.yearId, poolKey: "general", label: "General pool", broughtForwardPence: pence, additionsPence: 0, disposalProceedsPence: 0, allowanceClaimedPence: 0, balancingChargePence: 0, carriedForwardPence: pence });

function describeYearEnd(mode: string, create: Create) {
  describe(`year end acceptance: ${mode}`, () => {
    const T = 60_000;

    it("capital allowances: general pool 1000000 + 200000 - 100000 gives 275000 and carries 825000 into next year", () => withHarness(create, async (h) => {
      await setGeneralPool(h, 1_000_000);
      await createAsset(h.deps, h.businessId, { id: "new-oven", description: "New oven", acquiredOn: "2026-03-01", costPence: 200_000 });
      await createAsset(h.deps, h.businessId, { id: "old-mixer", description: "Old mixer", acquiredOn: "2020-03-01", costPence: 500_000 });
      await disposeAsset(h.deps, h.businessId, "old-mixer", { date: "2026-06-01", proceedsPence: 100_000 });
      await h.post("2026-05-01", "sales", [dr(h.bank, 5_000_000), cr(SYSTEM.sales, 5_000_000)]);

      const result = await runCapitalAllowances(h.deps, h.businessId, h.yearId);
      expect(result.totalClaimedPence).toBe(275_000);
      expect(await h.persistence.yearEndRepository.listPools(h.businessId, h.yearId)).toEqual([expect.objectContaining({ poolKey: "general", broughtForwardPence: 1_000_000, additionsPence: 200_000, disposalProceedsPence: 100_000, allowanceClaimedPence: 275_000, carriedForwardPence: 825_000 })]);

      // Next year starts from the carried-forward figure and running twice changes nothing.
      const next = await h.addYear("2027-01-01", "2027-12-31");
      await h.post("2027-03-01", "sales-2027", [dr(h.bank, 5_000_000), cr(SYSTEM.sales, 5_000_000)]);
      const second = await runCapitalAllowances(h.deps, h.businessId, next.id);
      expect(second.pools[0]).toMatchObject({ broughtForwardPence: 825_000, allowanceClaimedPence: 206_250, carriedForwardPence: 618_750 });
      expect(await runCapitalAllowances(h.deps, h.businessId, next.id)).toEqual(second);
    }), T);

    it("capital allowances: a non-commercial car costing 3000000 enters its own pool at 2200000 with allowance 550000", () => withHarness(create, async (h) => {
      await createAsset(h.deps, h.businessId, { id: "van", description: "Delivery car", acquiredOn: "2026-02-01", costPence: 3_000_000, isCar: true });
      await h.post("2026-05-01", "sales", [dr(h.bank, 9_000_000), cr(SYSTEM.sales, 9_000_000)]);
      const result = await runCapitalAllowances(h.deps, h.businessId, h.yearId);
      expect(result.pools).toHaveLength(1);
      expect(result.pools[0]).toMatchObject({ poolKey: "car:van", additionsPence: 2_200_000, allowanceClaimedPence: 550_000, carriedForwardPence: 1_650_000 });
    }), T);

    it("capital allowances: pool 50000 and proceeds 80000 give a balancing charge of 30000 added to profit", () => withHarness(create, async (h) => {
      await setGeneralPool(h, 50_000);
      await createAsset(h.deps, h.businessId, { id: "scale", description: "Old scale", acquiredOn: "2019-01-01", costPence: 70_000 });
      await disposeAsset(h.deps, h.businessId, "scale", { date: "2026-04-01", proceedsPence: 80_000 });
      await h.post("2026-05-01", "sales", [dr(h.bank, 1_000_000), cr(SYSTEM.sales, 1_000_000)]);
      const bridge = await taxBridge(h.deps, h.businessId, h.yearId);
      expect(bridge.addBacks).toEqual([expect.objectContaining({ label: "Balancing charge on assets sold", pence: 30_000 })]);
      expect(bridge.taxableProfitPence).toBe(1_030_000);
    }), T);

    it("capital allowances: a nine-month first period gets nine twelfths of the annual allowance", () => withHarness(create, async (h) => {
      // The same stored year, read as a period that began on 1 April.
      const nineMonths = { ...h.deps, money: {
        findYear: async (id: string, businessId: typeof h.businessId) => { const year = await h.persistence.moneyRepository.findYear(id, businessId); return year ? { ...year, startDate: "2026-04-01" } : null; },
        listYears: async () => [],
        setOpening: async () => {},
      } };
      await createAsset(nineMonths, h.businessId, { description: "Fit-out", acquiredOn: "2026-04-10", costPence: 1_200_000 });
      await h.post("2026-05-01", "sales", [dr(h.bank, 9_000_000), cr(SYSTEM.sales, 9_000_000)]);
      const result = await runCapitalAllowances(nineMonths, h.businessId, h.yearId);
      expect(result.pools[0]).toMatchObject({ allowanceClaimedPence: 225_000, carriedForwardPence: 975_000 });
    }), T);

    it("capital allowances: a claim above the year's profit is limited and the rest carried forward", () => withHarness(create, async (h) => {
      await setGeneralPool(h, 1_000_000);
      await h.post("2026-05-01", "sales", [dr(h.bank, 100_000), cr(SYSTEM.sales, 100_000)]);
      const result = await runCapitalAllowances(h.deps, h.businessId, h.yearId);
      expect(result.pools[0]).toMatchObject({ allowanceClaimedPence: 100_000, carriedForwardPence: 900_000 });
      expect((await taxBridge(h.deps, h.businessId, h.yearId)).taxableProfitPence).toBe(0);
    }), T);

    it("stock: opening 500000, purchases 2000000, closing count 600000 give cost of goods sold 1900000", () => withHarness(create, async (h) => {
      await postOpeningPosition(h.deps, h.businessId, h.yearId, { bank: [{ accountId: h.bank.slice("bank:".length), pence: 100_000 }], stockPence: 500_000 }, h.ownerId as never);
      await h.post("2026-03-01", "stock-buy", [dr(SYSTEM.purchases, 2_000_000), cr(CONTROL.tradeCreditors, 2_000_000)]);
      const position = await enterClosingStock(h.deps, h.businessId, h.yearId, 600_000, h.ownerId as never);
      expect(position).toEqual({ openingPence: 500_000, purchasesPence: 2_000_000, closingPence: 600_000, costOfGoodsSoldPence: 1_900_000 });
      // The count is the stock asset at year end; entering it again replaces the entries.
      expect((await h.ledger.balances(h.businessId, { to: "2026-12-31" })).get(CONTROL.stock)).toBe(600_000);
      expect((await enterClosingStock(h.deps, h.businessId, h.yearId, 700_000, h.ownerId as never)).costOfGoodsSoldPence).toBe(1_800_000);
      expect(await stockPosition(h.deps, h.businessId, h.yearId)).toMatchObject({ costOfGoodsSoldPence: 1_800_000 });
    }), T);

    it("stock: goods taken for own use are income at market value and a drawing", () => withHarness(create, async (h) => {
      await recordOwnUseOfGoods(h.deps, h.businessId, h.yearId, 4_500, h.ownerId as never);
      const balances = await h.ledger.balances(h.businessId, { to: "2026-12-31" });
      expect(balances.get(SYSTEM.ownUseGoods)).toBe(-4_500);
      expect(balances.get(CONTROL.ownerDrawings)).toBe(4_500);
    }), T);

    it("tax bridge: profit 3000000 with depreciation 200000, fines 5000 and allowances 275000 gives taxable profit 2930000", () => withHarness(create, async (h) => {
      await setGeneralPool(h, 1_000_000);
      await createAsset(h.deps, h.businessId, { id: "new-oven", description: "New oven", acquiredOn: "2026-03-01", costPence: 200_000 });
      await createAsset(h.deps, h.businessId, { id: "old-mixer", description: "Old mixer", acquiredOn: "2020-03-01", costPence: 500_000 });
      await disposeAsset(h.deps, h.businessId, "old-mixer", { date: "2026-06-01", proceedsPence: 100_000 });
      await h.post("2026-05-01", "sales", [dr(h.bank, 3_235_000), cr(SYSTEM.sales, 3_235_000)]);
      await h.post("2026-12-31", "dep", [dr(SYSTEM.depreciation, 200_000), cr(CONTROL.accumulatedDepreciation, 200_000)]);
      await h.post("2026-06-01", "fine", [dr("expense.fines", 5_000), cr(h.bank, 5_000)]);
      await h.post("2026-07-01", "client-lunch", [dr("expense.entertaining", 30_000), cr(h.bank, 30_000)]);

      const bridge = await taxBridge(h.deps, h.businessId, h.yearId);
      expect(bridge.accountingProfitPence).toBe(3_000_000);
      expect(bridge.addBacks.map((line) => [line.label, line.pence])).toEqual([["Not allowable: Depreciation", 200_000], ["Not allowable: Fines and penalties", 5_000]]);
      expect(bridge.addBacks.every((line) => line.guidanceUrl.startsWith("https://www.gov.je/"))).toBe(true);
      expect(bridge.capitalAllowancesPence).toBe(275_000);
      expect(bridge.taxableProfitPence).toBe(2_930_000);
      // Entertaining is a question, not a decision.
      expect(bridge.questions).toEqual([expect.objectContaining({ key: "entertaining", amountPence: 30_000, answered: false })]);
    }), T);

    it("tax bridge: losses brought forward are used only against a profit", () => withHarness(create, async (h) => {
      await h.persistence.yearEndRepository.saveAnswer({ businessId: h.businessId, financialYearId: h.yearId, questionKey: "losses_brought_forward", answer: { pence: 700_000 }, answeredBy: h.ownerId as never });
      await h.post("2026-05-01", "sales", [dr(h.bank, 500_000), cr(SYSTEM.sales, 500_000)]);
      expect(await taxBridge(h.deps, h.businessId, h.yearId)).toMatchObject({ lossesBroughtForwardPence: 500_000, lossesAvailablePence: 700_000, taxableProfitPence: 0 });
    }), T);

    it("private use: home costs of 240000 at a stated 20% business share move 48000 to the allowable category", () => withHarness(create, async (h) => {
      await h.post("2026-06-01", "home", [dr("expense.home", 240_000), cr(h.bank, 240_000)]);
      await h.post("2026-05-01", "sales", [dr(h.bank, 1_000_000), cr(SYSTEM.sales, 1_000_000)]);
      const result = await applyPrivateUse(h.deps, h.businessId, h.yearId, { fromAccount: "expense.home", toAccount: "expense.premises", businessSharePercent: 20 }, h.ownerId as never);
      expect(result).toEqual({ grossPence: 240_000, businessPence: 48_000, privatePence: 192_000 });
      const balances = await h.ledger.balances(h.businessId, { to: "2026-12-31" });
      expect(balances.get("expense.premises")).toBe(48_000);
      expect(balances.get("expense.home")).toBe(192_000);
      // More home costs later: the share is recomputed over the whole account, not stacked.
      await h.post("2026-11-01", "home-2", [dr("expense.home", 60_000), cr(h.bank, 60_000)]);
      expect((await applyPrivateUse(h.deps, h.businessId, h.yearId, { fromAccount: "expense.home", toAccount: "expense.premises", businessSharePercent: 20 }, h.ownerId as never)).businessPence).toBe(60_000);
      expect((await h.ledger.balances(h.businessId, { to: "2026-12-31" })).get("expense.home")).toBe(240_000);
      const bridge = await taxBridge(h.deps, h.businessId, h.yearId);
      expect(bridge.addBacks).toEqual([expect.objectContaining({ label: "Private share of Home costs", pence: 240_000 })]);
      expect(businessShareFromMileage(3_000, 12_000)).toBe(25);
    }), T);

    it("prepayment: a 120000 insurance invoice dated 2026-10-01 covering twelve months is proposed at 90000 and posted only when confirmed", () => withHarness(create, async (h) => {
      await h.post("2026-10-01", "ins-1", [dr("expense.premises", 120_000), cr(CONTROL.tradeCreditors, 120_000)], "purchase_invoice", "Insurance renewal 12 months");
      await h.post("2026-10-05", "fuel-1", [dr("expense.motor_fuel", 5_000), cr(CONTROL.tradeCreditors, 5_000)], "purchase_invoice", "Fuel");
      const asked = await proposeYearApportionments(h.deps, h.businessId, h.yearId);
      expect(asked.proposals).toEqual([]);
      expect(asked.suggestions).toEqual([expect.objectContaining({ sourceId: "ins-1", netPence: 120_000 })]);

      await setCoverage(h.deps, h.businessId, h.yearId, { sourceId: "ins-1", account: "expense.premises", coverFrom: "2026-10-01", coverMonths: 12 }, h.ownerId as never);
      const { proposals } = await proposeYearApportionments(h.deps, h.businessId, h.yearId);
      expect(proposals).toEqual([expect.objectContaining({ kind: "prepayment", amountPence: 90_000, account: "expense.premises" })]);
      expect(await h.ledger.listEntries(h.businessId, { sourceKind: "prepayment" })).toEqual([]);

      await confirmApportionment(h.deps, h.businessId, h.yearId, proposals[0].key, h.ownerId as never);
      await confirmApportionment(h.deps, h.businessId, h.yearId, proposals[0].key, h.ownerId as never);
      expect(await h.ledger.listEntries(h.businessId, { sourceKind: "prepayment" })).toHaveLength(2);
      const atYearEnd = await h.ledger.balances(h.businessId, { to: "2026-12-31" });
      expect(atYearEnd.get(CONTROL.prepayments)).toBe(90_000);
      expect(atYearEnd.get("expense.premises")).toBe(30_000);
      const next = await h.ledger.balances(h.businessId, { from: "2027-01-01", to: "2027-12-31" });
      expect(next.get("expense.premises")).toBe(90_000);
      expect((await h.ledger.balances(h.businessId, { to: "2027-01-01" })).get(CONTROL.prepayments)).toBe(0);
    }), T);

    it("unpaid at year end: a supplier invoice of 10000 with 4000 outstanding shows 4000 owed and the creditor is 4000", () => withHarness(create, async (h) => {
      await h.post("2026-11-20", "inv-10", [dr(SYSTEM.purchases, 10_000), cr(CONTROL.tradeCreditors, 10_000)], "purchase_invoice");
      await h.post("2026-12-20", "pay-a", [dr(CONTROL.tradeCreditors, 6_000), cr(h.bank, 6_000)], "movement");
      h.sources.push({ source: "purchase_invoice", id: "inv-10", account: CONTROL.tradeCreditors, contactName: "Harbour Flour Ltd", date: "2026-11-20", reference: "INV-10", outstandingPence: -4_000 });
      h.allocations.push({ id: "a1", movementId: "pay-a", source: "purchase_invoice", itemId: "inv-10", account: CONTROL.tradeCreditors, amountPence: 6_000, date: "2026-12-20" });

      const unpaid = await unpaidAt(h.deps, h.businessId, "2026-12-31");
      expect(unpaid.creditors).toMatchObject({ totalPence: 4_000, ledgerPence: 4_000, ties: true });
      expect(unpaid.creditors.items).toEqual([expect.objectContaining({ id: "inv-10", owedPence: 4_000 })]);
      expect(unpaid.debtors.items).toEqual([]);
      expect((await openingPositionFor(h.deps, h.businessId, (await h.addYear("2027-01-01", "2027-12-31")).id)).accounts).toContainEqual(expect.objectContaining({ account: CONTROL.tradeCreditors, pence: -4_000 }));
    }), T);

    it("part payment across the year end: the unpaid part stays a creditor at 31 December and clears next year", () => withHarness(create, async (h) => {
      await h.post("2026-11-20", "inv-10", [dr(SYSTEM.purchases, 10_000), cr(CONTROL.tradeCreditors, 10_000)], "purchase_invoice");
      await h.post("2026-12-20", "pay-a", [dr(CONTROL.tradeCreditors, 6_000), cr(h.bank, 6_000)], "movement");
      // The second part is paid in January. Allocated totals are cumulative, so the source now reports nothing outstanding.
      await h.post("2027-01-10", "pay-b", [dr(CONTROL.tradeCreditors, 4_000), cr(h.bank, 4_000)], "movement");
      h.sources.push({ source: "purchase_invoice", id: "inv-10", account: CONTROL.tradeCreditors, contactName: "Harbour Flour Ltd", date: "2026-11-20", reference: "INV-10", outstandingPence: 0 });
      h.allocations.push(
        { id: "a1", movementId: "pay-a", source: "purchase_invoice", itemId: "inv-10", account: CONTROL.tradeCreditors, amountPence: 6_000, date: "2026-12-20" },
        { id: "a2", movementId: "pay-b", source: "purchase_invoice", itemId: "inv-10", account: CONTROL.tradeCreditors, amountPence: 4_000, date: "2027-01-10" },
      );
      const atYearEnd = await unpaidAt(h.deps, h.businessId, "2026-12-31");
      expect(atYearEnd.creditors).toMatchObject({ totalPence: 4_000, ledgerPence: 4_000, ties: true });
      const later = await unpaidAt(h.deps, h.businessId, "2027-01-31");
      expect(later.creditors).toMatchObject({ totalPence: 0, ledgerPence: 0, ties: true });
      expect((await h.ledger.balances(h.businessId, { to: "2026-12-31" })).get(CONTROL.tradeCreditors)).toBe(-4_000);
      expect((await h.ledger.balances(h.businessId, { to: "2027-01-31" })).get(CONTROL.tradeCreditors)).toBe(0);
    }), T);

    it("unpaid lists: an invoice the source no longer lists shows as a difference from the books and keeps the check open", () => withHarness(create, async (h) => {
      await h.post("2026-11-20", "inv-10", [dr(SYSTEM.purchases, 10_000), cr(CONTROL.tradeCreditors, 10_000)], "purchase_invoice");
      await h.addYear("2027-01-01", "2027-12-31");
      const [stock, , unpaidCheck] = createYearEndCloseChecks(() => h.deps);
      const unpaid = await unpaidAt(h.deps, h.businessId, "2026-12-31");
      expect(unpaid.creditors).toMatchObject({ totalPence: 0, ledgerPence: 10_000, ties: false });
      const range = { from: "2026-01-01", to: "2026-12-31" };
      expect((await unpaidCheck.run(h.businessId, range)).status).toBe("open");
      expect((await stock.run(h.businessId, { from: "2026-07-01", to: "2026-09-30" })).status).toBe("not_applicable");
      // Once the list matches the books, confirming it makes the check done; a change reopens it.
      h.sources.push({ source: "purchase_invoice", id: "inv-10", account: CONTROL.tradeCreditors, contactName: null, date: "2026-11-20", reference: null, outstandingPence: -10_000 });
      expect((await unpaidCheck.run(h.businessId, range)).status).toBe("open");
      await confirmUnpaidLists(h.deps, h.businessId, h.yearId, h.ownerId as never);
      expect((await unpaidCheck.run(h.businessId, range)).status).toBe("done");
      await h.post("2026-12-01", "inv-11", [dr(SYSTEM.purchases, 500), cr(CONTROL.tradeCreditors, 500)], "purchase_invoice");
      h.sources.push({ source: "purchase_invoice", id: "inv-11", account: CONTROL.tradeCreditors, contactName: null, date: "2026-12-01", reference: null, outstandingPence: -500 });
      expect((await unpaidCheck.run(h.businessId, range)).status).toBe("open");
    }), T);

    it("close checks: stock_entered and assets_reviewed", () => withHarness(create, async (h) => {
      const [stock, assets] = createYearEndCloseChecks(() => h.deps);
      const range = { from: "2026-01-01", to: "2026-12-31" };
      expect((await stock.run(h.businessId, range)).status).toBe("open");
      await enterClosingStock(h.deps, h.businessId, h.yearId, 0, h.ownerId as never);
      expect((await stock.run(h.businessId, range)).status).toBe("done");

      expect((await assets.run(h.businessId, range)).status).toBe("not_applicable");
      await createAsset(h.deps, h.businessId, { id: "oven", description: "Oven", acquiredOn: "2026-03-01", costPence: 200_000 });
      expect((await assets.run(h.businessId, range)).status).toBe("open");
      const { confirmAssetsReviewed } = await import("../../../src/modules/yearend/close-checks");
      await confirmAssetsReviewed(h.deps, h.businessId, h.yearId, h.ownerId as never);
      expect((await assets.run(h.businessId, range)).status).toBe("done");
      await createAsset(h.deps, h.businessId, { id: "fridge", description: "Fridge", acquiredOn: "2026-04-01", costPence: 100_000 });
      expect((await assets.run(h.businessId, range)).status).toBe("open");
    }), T);

    it("book depreciation: straight line by months owned, never beyond cost, one replaceable entry per asset", () => withHarness(create, async (h) => {
      await createAsset(h.deps, h.businessId, { id: "oven", description: "Oven", acquiredOn: "2026-04-15", costPence: 120_000, depreciationRatePercent: 20 });
      expect(await postDepreciation(h.deps, h.businessId, h.yearId)).toBe(18_000); // nine months of 24000 a year
      expect(await postDepreciation(h.deps, h.businessId, h.yearId)).toBe(18_000);
      expect(await h.ledger.listEntries(h.businessId, { sourceKind: "depreciation" })).toHaveLength(1);
      const register = await assetRegister(h.deps, h.businessId, "2026-12-31");
      expect(register).toEqual([expect.objectContaining({ accumulatedDepreciationPence: 18_000, bookValuePence: 102_000 })]);
      expect(await assetRegister(h.deps, h.businessId, "2026-03-31")).toEqual([]);
    }), T);

    it("approval: refused while a close check is open without a note; approval locks, snapshots with a hash and rule rows, and carries the balance sheet into next year", () => withHarness(create, async (h) => {
      await postOpeningPosition(h.deps, h.businessId, h.yearId, { bank: [{ accountId: h.bank.slice("bank:".length), pence: 100_000 }], unpaidSuppliers: [{ reference: "OPEN-1", date: "2025-12-10", pence: 20_000, contactName: "Old Supplier" }], assets: [{ description: "Oven", acquiredOn: "2024-05-01", costPence: 300_000 }] }, h.ownerId as never);
      await h.post("2026-05-01", "sales", [dr(h.bank, 400_000), cr(SYSTEM.sales, 400_000)]);
      await h.post("2026-06-01", "costs", [dr("expense.premises", 150_000), cr(h.bank, 150_000)]);
      h.checks.push({ key: "bank_covered", run: async () => ({ status: "open", detail: "March has no statement.", es: "March has no statement." }) });
      h.checks.push({ key: "gst_filed", run: async () => ({ status: "not_applicable", detail: "Not registered.", es: "Not registered." }) });

      await expect(approveYear(h.deps, h.businessId, h.yearId, h.ownerId as never)).rejects.toMatchObject({ code: "CHECKS_OPEN", detail: [{ key: "bank_covered", detail: "March has no statement." }] });
      expect(await yearSnapshot(h.deps, h.businessId, h.yearId)).toBeNull();
      expect(await h.ledger.isLocked(h.businessId, "2026-06-01")).toBe(false);

      const approved = await approveYear(h.deps, h.businessId, h.yearId, h.ownerId as never, { notes: { bank_covered: "March statement is on its way; I will import it next week." } });
      expect(approved.valid).toBe(true);
      expect(approved.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(hashSnapshot(approved.snapshot)).toBe(approved.sha256);
      expect(approved.snapshot.rulesUsed.map((rule) => rule.name).sort()).toEqual(["tax.capital_allowance_rate", "tax.car_cost_cap"]);
      expect(approved.snapshot.closeChecks).toEqual([
        { key: "bank_covered", status: "open", detail: "March has no statement.", note: "March statement is on its way; I will import it next week." },
        { key: "gst_filed", status: "not_applicable", detail: "Not registered.", note: null },
      ]);
      expect(approved.snapshot.profitAndLoss).toEqual({ incomePence: 400_000, costOfSalesPence: 0, expensesPence: 150_000, profitPence: 250_000 });
      expect(approved.snapshot.trialBalance.reduce((sum, line) => sum + line.debitPence - line.creditPence, 0)).toBe(0);
      expect(approved.snapshot.unpaid.creditors.totalPence).toBe(20_000);

      // The year is locked, and approving again is the same approval.
      await expect(h.post("2026-06-02", "late", [dr("expense.premises", 100), cr(h.bank, 100)])).rejects.toBeInstanceOf(LedgerError);
      const again = await approveYear(h.deps, h.businessId, h.yearId, h.ownerId as never);
      expect(again.sha256).toBe(approved.sha256);
      expect((await h.persistence.tenancyRepository.listAuditEvents(h.businessId)).filter((event) => event.type === "financial_year_approved")).toHaveLength(1);

      // Next year's opening balances are this year's closing balance sheet accounts.
      const next = await h.addYear("2027-01-01", "2027-12-31");
      await h.post("2027-02-01", "sales-27", [dr(h.bank, 50_000), cr(SYSTEM.sales, 50_000)]);
      const opening = await openingPositionFor(h.deps, h.businessId, next.id);
      expect(opening).toEqual(approved.snapshot.closingPosition);
      expect(opening.profitToDatePence).toBe(250_000);
      expect(opening.accounts.find((line) => line.account === h.bank)?.pence).toBe(100_000 + 400_000 - 150_000);
      expect(opening.accounts.find((line) => line.account === CONTROL.tradeCreditors)?.pence).toBe(-20_000);
    }), T);

    it("reopening: needs a reason, invalidates the snapshot and its filing packs, and unlocks the year", () => withHarness(create, async (h) => {
      await h.post("2026-05-01", "sales", [dr(h.bank, 400_000), cr(SYSTEM.sales, 400_000)]);
      await expect(reopenYear(h.deps, h.businessId, h.yearId, "because", h.ownerId as never)).rejects.toMatchObject({ code: "YEAR_NOT_APPROVED" });
      await approveYear(h.deps, h.businessId, h.yearId, h.ownerId as never);
      await expect(reopenYear(h.deps, h.businessId, h.yearId, "   ", h.ownerId as never)).rejects.toMatchObject({ code: "REASON_REQUIRED" });
      expect(await h.ledger.isLocked(h.businessId, "2026-05-01")).toBe(true);

      await reopenYear(h.deps, h.businessId, h.yearId, "A supplier credit note arrived.", h.ownerId as never);
      expect(h.invalidated).toEqual([`${h.yearId}:A supplier credit note arrived.`]);
      expect(await h.ledger.isLocked(h.businessId, "2026-05-01")).toBe(false);
      const stored = await yearSnapshot(h.deps, h.businessId, h.yearId);
      expect(stored).toMatchObject({ valid: false });
      expect(stored?.invalidatedAt).not.toBeNull();

      // Approving again makes a fresh, valid snapshot.
      await h.post("2026-05-02", "credit-note", [dr(h.bank, 1_000), cr(SYSTEM.sales, 1_000)]);
      const second = await approveYear(h.deps, h.businessId, h.yearId, h.ownerId as never);
      expect(second.valid).toBe(true);
      expect(second.sha256).not.toBe(stored?.sha256);
    }), T);

    it("opening position: bank 100000, one unpaid supplier invoice 20000 and one asset at cost 300000 post one balanced entry the day before the first year", () => withHarness(create, async (h) => {
      const result = await postOpeningPosition(h.deps, h.businessId, h.yearId, {
        bank: [{ accountId: h.bank.slice("bank:".length), pence: 100_000 }],
        unpaidSuppliers: [{ reference: "OLD-7", date: "2025-12-10", pence: 20_000, contactName: "Old Supplier" }],
        assets: [{ description: "Deck oven", acquiredOn: "2024-05-01", costPence: 300_000 }],
        taxPools: [{ poolKey: "general", label: "General pool", pence: 250_000 }],
        lossesBroughtForwardPence: 40_000,
        evidenceDocumentId: "doc-prior-accounts",
      }, h.ownerId as never);
      expect(result).toEqual({ date: "2025-12-31", capitalPence: 380_000 });

      const entries = await h.ledger.listEntries(h.businessId, { sourceKind: "opening_position" });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ date: "2025-12-31", documentId: "doc-prior-accounts" });
      expect(entries[0].lines.reduce((sum, line) => sum + line.debitPence - line.creditPence, 0)).toBe(0);
      expect(entries[0].lines.map((line) => [line.account, line.debitPence - line.creditPence]).sort()).toEqual([
        [CONTROL.fixedAssets, 300_000], [CONTROL.ownerCapital, -380_000], [CONTROL.tradeCreditors, -20_000], [h.bank, 100_000],
      ].sort());

      // The form reads back what it saved, because saving again replaces it all.
      expect(await savedOpeningPosition(h.deps, h.businessId, h.yearId)).toEqual({ bank: [{ accountId: h.bank.slice("bank:".length), pence: 100_000 }], stockPence: 0, supplier: { reference: "OLD-7", date: "2025-12-10", pence: 20_000 } });

      // Same position again: nothing new. The asset is in the register, the pool and losses are carried.
      await postOpeningPosition(h.deps, h.businessId, h.yearId, { bank: [{ accountId: h.bank.slice("bank:".length), pence: 100_000 }], unpaidSuppliers: [{ reference: "OLD-7", date: "2025-12-10", pence: 20_000, contactName: "Old Supplier" }], assets: [{ description: "Deck oven", acquiredOn: "2024-05-01", costPence: 300_000 }], taxPools: [{ poolKey: "general", label: "General pool", pence: 250_000 }], lossesBroughtForwardPence: 40_000, evidenceDocumentId: "doc-prior-accounts" }, h.ownerId as never);
      expect(await h.ledger.listEntries(h.businessId, { sourceKind: "opening_position" })).toHaveLength(1);
      expect(await assetRegister(h.deps, h.businessId, "2026-12-31")).toHaveLength(1);
      expect((await h.persistence.yearEndRepository.listPools(h.businessId, h.yearId))[0].carriedForwardPence).toBe(250_000);

      // The unpaid supplier invoice is an open item the bank can settle; settled() receives the cumulative total.
      const items = createOpeningItemSource(() => h.deps);
      expect(await items.list(h.businessId)).toEqual([expect.objectContaining({ source: "opening_position", account: CONTROL.tradeCreditors, outstandingPence: -20_000, reference: "OLD-7" })]);
      const [item] = await items.list(h.businessId);
      await items.settled(h.businessId, item.id, 8_000, "2026-02-01");
      expect((await items.list(h.businessId))[0].outstandingPence).toBe(-12_000);
      await items.settled(h.businessId, item.id, 20_000, "2026-03-01");
      expect(await items.list(h.businessId)).toEqual([]);

      await expect(postOpeningPosition(h.deps, h.businessId, h.yearId, { bank: [] }, h.ownerId as never)).rejects.toBeInstanceOf(YearEndError);
    }), T);
  });
}

describeYearEnd("memory", async () => ({ persistence: createPersistenceContext({ mode: "memory" }), close: async () => {} }));
describeYearEnd("postgres", async () => {
  const database = await createTestDatabase();
  return { persistence: createPersistenceContext({ mode: "postgres", database: database.db }), close: database.close };
});
