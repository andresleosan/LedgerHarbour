import { describe, expect, it } from "vitest";

import { computeGstReturn, settlementOf } from "../../../src/modules/gst/return";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { CONTROL } from "../../../src/modules/ledger/standard-chart";
import { BUSINESS, fakeAllocations, gstProfiles, postAll, purchaseInvoice, saleCreditNote, saleInvoice, takings, workedQuarter } from "../../helpers/synthetic/gst";

const quarter = { from: "2026-07-01", to: "2026-09-30" };

async function setup(options: Parameters<typeof gstProfiles>[0] = {}, allocations = fakeAllocations()) {
  const ledger = createMemoryLedgerStore();
  return { ledger, deps: { ledger, profiles: gstProfiles(options), allocations } };
}

describe("computeGstReturn", () => {
  it("computes the worked quarter (not Customs-approved)", async () => {
    const { ledger, deps } = await setup();
    await postAll(ledger, workedQuarter());
    const result = await computeGstReturn(BUSINESS, quarter, deps);
    expect(result.boxes).toEqual([1_200_000, 200_000, 1_000_000, 400_000, 80_000, 50_000, 19_000, 31_000]);
    expect(result.warnings).toEqual([]);
    expect(settlementOf(result.boxes)).toEqual({ kind: "payable", amountPence: 31_000 });
    expect(result.lines[1]).toHaveLength(2);
    expect(result.lines[7]).toHaveLength(2);
  });

  it("the same quarter Customs-approved: no import GST is claimed", async () => {
    const { ledger, deps } = await setup({ customsApproved: true });
    await postAll(ledger, workedQuarter());
    const { boxes } = await computeGstReturn(BUSINESS, quarter, deps);
    expect(boxes[4]).toBe(80_000);
    expect(boxes[6]).toBe(15_000);
    expect(boxes[7]).toBe(35_000);
  });

  it("a credit note larger than the quarter's sales gives negative box 6 and a refundable box 8", async () => {
    const { ledger, deps } = await setup();
    await postAll(ledger, [saleInvoice("s1", "2026-07-10", "standard", 100_000, 5_000), saleCreditNote("c1", "2026-08-10", "standard", 300_000, 15_000)]);
    const { boxes } = await computeGstReturn(BUSINESS, quarter, deps);
    expect(boxes[0]).toBe(-200_000);
    expect(boxes[5]).toBe(-10_000);
    expect(boxes[7]).toBe(-10_000);
    expect(settlementOf(boxes)).toEqual({ kind: "refundable", amountPence: 10_000 });
  });

  it("warns when box 6 is above 5% of box 3 or box 7 above 5% of boxes 4 and 5", async () => {
    const { ledger, deps } = await setup();
    await postAll(ledger, [saleInvoice("s1", "2026-07-10", "standard", 100_000, 5_001), purchaseInvoice("p1", "2026-07-11", "standard", 100_000, 5_001)]);
    const { warnings } = await computeGstReturn(BUSINESS, quarter, deps);
    expect(warnings.filter((warning) => warning.startsWith("Box 6"))).toHaveLength(1);
    expect(warnings.filter((warning) => warning.startsWith("Box 7"))).toHaveLength(1);
    expect(warnings[0]).toContain("5%");
  });

  it("retail scheme: takings of 105000 give output GST of 5000 (5/105), even when the posting carried no GST line", async () => {
    const { ledger, deps } = await setup({ scheme: "retail" });
    await postAll(ledger, [takings("t1", "2026-07-10", 100_000, 5_000), takings("t2", "2026-07-11", 105_000, 0)]);
    const { boxes } = await computeGstReturn(BUSINESS, quarter, deps);
    expect(boxes[5]).toBe(10_000);
    expect(boxes[0]).toBe(200_000);
  });

  it("cash accounting: an invoice issued in quarter 1 and paid in quarter 2 appears in quarter 2", async () => {
    const allocations = fakeAllocations([{ source: "sales_invoice", itemId: "s1", amountPence: 105_000, date: "2026-05-02" }]);
    const { ledger, deps } = await setup({ scheme: "cash" }, allocations);
    await postAll(ledger, [saleInvoice("s1", "2026-02-10", "standard", 100_000, 5_000)]);
    const q1 = await computeGstReturn(BUSINESS, { from: "2026-01-01", to: "2026-03-31" }, deps);
    const q2 = await computeGstReturn(BUSINESS, { from: "2026-04-01", to: "2026-06-30" }, deps);
    expect(q1.boxes.every((box) => box === 0)).toBe(true);
    expect(q2.boxes[0]).toBe(100_000);
    expect(q2.boxes[5]).toBe(5_000);
  });

  it("cash accounting: a part payment counts its share, and the shares add up to the whole", async () => {
    const allocations = fakeAllocations([
      { source: "sales_invoice", itemId: "s1", amountPence: 35_000, date: "2026-02-20" },
      { source: "sales_invoice", itemId: "s1", amountPence: 70_000, date: "2026-05-02" },
    ]);
    const { ledger, deps } = await setup({ scheme: "cash" }, allocations);
    await postAll(ledger, [saleInvoice("s1", "2026-02-10", "standard", 100_000, 5_000)]);
    const q1 = await computeGstReturn(BUSINESS, { from: "2026-01-01", to: "2026-03-31" }, deps);
    const q2 = await computeGstReturn(BUSINESS, { from: "2026-04-01", to: "2026-06-30" }, deps);
    expect(q1.boxes[5] + q2.boxes[5]).toBe(5_000);
    expect(q1.boxes[0] + q2.boxes[0]).toBe(100_000);
    expect(q1.boxes[5]).toBe(1_667);
  });

  it("input GST of 2500 on an invoice dated 2026-01-15 and unpaid is reversed in the period holding 2026-07-15 and claimed again when paid", async () => {
    const allocations = fakeAllocations([{ source: "purchase_invoice", itemId: "p1", amountPence: 52_500, date: "2026-10-20" }]);
    const { ledger, deps } = await setup({}, allocations);
    await postAll(ledger, [purchaseInvoice("p1", "2026-01-15", "standard", 50_000, 2_500)]);
    const period = (from: string, to: string) => computeGstReturn(BUSINESS, { from, to }, deps).then((result) => result.boxes[6]);
    expect(await period("2026-01-01", "2026-03-31")).toBe(2_500);
    expect(await period("2026-04-01", "2026-06-30")).toBe(0);
    expect(await period("2026-07-01", "2026-09-30")).toBe(-2_500);
    expect(await period("2026-10-01", "2026-12-31")).toBe(2_500);
  });

  it("input GST paid before the six months is never reversed", async () => {
    const allocations = fakeAllocations([{ source: "purchase_invoice", itemId: "p1", amountPence: 52_500, date: "2026-03-01" }]);
    const { ledger, deps } = await setup({}, allocations);
    await postAll(ledger, [purchaseInvoice("p1", "2026-01-15", "standard", 50_000, 2_500)]);
    expect(await computeGstReturn(BUSINESS, { from: "2026-07-01", to: "2026-09-30" }, deps).then((result) => result.boxes[6])).toBe(0);
  });

  it("an entry of source kind bad_debt_relief of 2500 adds 2500 to box 7", async () => {
    const { ledger, deps } = await setup();
    await ledger.post({
      businessId: BUSINESS, sourceKind: "bad_debt_relief", sourceId: "d1", date: "2026-08-01", narrative: "Bad debt relief",
      lines: [{ account: CONTROL.gst, debitPence: 2_500, creditPence: 0 }, { account: CONTROL.tradeDebtors, debitPence: 0, creditPence: 2_500 }],
    });
    const { boxes, lines } = await computeGstReturn(BUSINESS, quarter, deps);
    expect(boxes[6]).toBe(2_500);
    expect(lines[7]).toHaveLength(1);
  });

  it("registration part-way through the period: a purchase the day before the date is in no box, one on the date is (Review Focus 3)", async () => {
    const { ledger, deps } = await setup({ from: "2026-07-01" });
    await postAll(ledger, [
      purchaseInvoice("before", "2026-06-30", "standard", 10_000, 500),
      purchaseInvoice("on", "2026-07-01", "standard", 20_000, 1_000),
    ]);
    const { boxes } = await computeGstReturn(BUSINESS, { from: "2026-06-01", to: "2026-07-31" }, deps);
    expect(boxes[3]).toBe(20_000);
    expect(boxes[6]).toBe(1_000);
    const earlier = await computeGstReturn(BUSINESS, { from: "2026-04-01", to: "2026-06-30" }, deps);
    expect(earlier.boxes.every((box) => box === 0)).toBe(true);
  });

  it("a void after the period is locked leaves that period's return unchanged and shows in the current period (Review Focus 2)", async () => {
    const { ledger, deps } = await setup();
    await postAll(ledger, [saleInvoice("s1", "2026-02-10", "standard", 100_000, 5_000), purchaseInvoice("p1", "2026-02-12", "standard", 40_000, 2_000)]);
    const q1 = { from: "2026-01-01", to: "2026-03-31" };
    const before = await computeGstReturn(BUSINESS, q1, deps);
    await ledger.lock(BUSINESS, { ...q1, kind: "gst_period", reason: "filed" }, "actor" as never);
    await ledger.voidSource(BUSINESS, "sales_invoice", "s1", "2026-04-05");
    expect(await computeGstReturn(BUSINESS, q1, deps)).toEqual(before);
    const q2 = await computeGstReturn(BUSINESS, { from: "2026-04-01", to: "2026-06-30" }, deps);
    expect(q2.boxes[0]).toBe(-100_000);
    expect(q2.boxes[5]).toBe(-5_000);
  });

  it("ignores entries without a side, wages and pay runs", async () => {
    const { ledger, deps } = await setup();
    await postAll(ledger, [
      { sourceKind: "pay_run", sourceId: "r1", date: "2026-08-01", narrative: "Pay run", lines: [{ account: "expense.wages", debitPence: 1_000, creditPence: 0, gstSide: "purchase", gstTreatment: "standard" }, { account: "wages_payable", debitPence: 0, creditPence: 1_000 }] },
    ]);
    expect((await computeGstReturn(BUSINESS, quarter, deps)).boxes.every((box) => box === 0)).toBe(true);
  });
});
