import { describe, expect, it } from "vitest";

import { gstChecks, partialExemptionTest } from "../../../src/modules/gst/checks";
import { annualAccountingDates, gstPeriodContaining, gstPeriodsBetween, gstReturnDueDate } from "../../../src/modules/gst/periods";
import { checkSchemeEligibility } from "../../../src/modules/gst/schemes";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { CONTROL } from "../../../src/modules/ledger/standard-chart";
import type { CloseCheck } from "../../../src/modules/registry/contract";
import { BUSINESS, fakeAllocations, gstProfiles, postAll, saleInvoice, workedQuarter } from "../../helpers/synthetic/gst";

const quarter = { from: "2026-07-01", to: "2026-09-30" };
const open = (key: string): CloseCheck => ({ key, run: async () => ({ status: "open", detail: `${key} is open`, es: `${key} abierto` }) });
const done = (key: string): CloseCheck => ({ key, run: async () => ({ status: "done", detail: "ok", es: "ok" }) });

function setup(options: Parameters<typeof gstProfiles>[0] = {}) {
  const ledger = createMemoryLedgerStore();
  return { ledger, deps: { ledger, profiles: gstProfiles(options), allocations: fakeAllocations() } };
}

describe("gstChecks (GST-5)", () => {
  it("lets a clean quarter be approved and passes the box warnings on", async () => {
    const { ledger, deps } = setup();
    await postAll(ledger, workedQuarter());
    const result = await gstChecks(BUSINESS, quarter, { ...deps, closeChecks: [done("bank_reconciled"), done("tray_empty")] });
    expect(result).toMatchObject({ canApprove: true, blockers: [], warnings: [] });
  });

  it("an uncoded line (money on suspense) blocks approval", async () => {
    const { ledger, deps } = setup();
    await ledger.post({ businessId: BUSINESS, sourceKind: "movement", sourceId: "m1", date: "2026-08-01", narrative: "Unknown", lines: [{ account: CONTROL.suspense, debitPence: 500, creditPence: 0 }, { account: "bank:main", debitPence: 0, creditPence: 500 }] });
    const result = await gstChecks(BUSINESS, quarter, { ...deps, closeChecks: [] });
    expect(result.canApprove).toBe(false);
    expect(result.blockers.map((blocker) => blocker.key)).toEqual(["uncoded_lines"]);
  });

  it("a bank not reconciled to the period end blocks approval", async () => {
    const { deps } = setup();
    const result = await gstChecks(BUSINESS, quarter, { ...deps, closeChecks: [open("bank_reconciled")] });
    expect(result.canApprove).toBe(false);
    expect(result.blockers).toEqual([{ key: "bank_not_reconciled", detail: "bank_reconciled is open", es: "bank_reconciled abierto" }]);
  });

  it("returns the previous period so the screen can compare", async () => {
    const { ledger, deps } = setup();
    await postAll(ledger, [saleInvoice("s0", "2026-05-10", "standard", 10_000, 500)]);
    const result = await gstChecks(BUSINESS, quarter, { ...deps, closeChecks: [] });
    expect(result.previousBoxes?.[5]).toBe(500);
  });
});

describe("partial exemption (GST-10)", () => {
  it("exempt sales of 5% of total sales pass the simple test; above 5% do not and the handoff pack is offered", async () => {
    const at = setup();
    await postAll(at.ledger, [saleInvoice("s1", "2026-07-10", "standard", 950_000, 47_500), saleInvoice("s2", "2026-07-11", "exempt", 50_000)]);
    expect(await partialExemptionTest(BUSINESS, quarter, at.deps)).toMatchObject({ passes: true, exemptSalesPence: 50_000, totalSalesPence: 1_000_000, offerHandoffPack: false });
    const above = setup();
    await postAll(above.ledger, [saleInvoice("s1", "2026-07-10", "standard", 949_999, 47_500), saleInvoice("s2", "2026-07-11", "exempt", 50_001)]);
    const result = await partialExemptionTest(BUSINESS, quarter, above.deps);
    expect(result).toMatchObject({ passes: false, offerHandoffPack: true });
    expect(result.notSupportedReason).not.toBeNull();
  });
});

describe("schemes (GST-3)", () => {
  it("annual accounting: one return due 31 January, one interim payment due 31 July", async () => {
    await expect(annualAccountingDates({ from: "2026-01-01", to: "2026-12-31" })).resolves.toEqual({ returnDue: "2027-01-31", interimPaymentDue: "2026-07-31" });
  });

  it("annual accounting above the rule's turnover limit is refused; at the limit it is allowed", async () => {
    const above = setup();
    await postAll(above.ledger, [saleInvoice("s1", "2026-03-10", "standard", 500_001_00, 0)]);
    const refused = await checkSchemeEligibility(BUSINESS, "annual", "2026-07-01", above.deps);
    expect(refused).toMatchObject({ allowed: false, limitPence: 50_000_000, turnoverPence: 50_000_100 });
    const at = setup();
    await postAll(at.ledger, [saleInvoice("s1", "2026-03-10", "standard", 50_000_000, 0)]);
    expect((await checkSchemeEligibility(BUSINESS, "annual", "2026-07-01", at.deps)).allowed).toBe(true);
    expect((await checkSchemeEligibility(BUSINESS, "invoice", "2026-07-01", above.deps)).allowed).toBe(true);
  });

  it("cash accounting is checked against its own limit", async () => {
    const { ledger, deps } = setup();
    await postAll(ledger, [saleInvoice("s1", "2026-03-10", "standard", 125_000_100, 0)]);
    expect(await checkSchemeEligibility(BUSINESS, "cash", "2026-07-01", deps)).toMatchObject({ allowed: false, limitPence: 125_000_000 });
  });
});

describe("periods", () => {
  it("finds calendar quarters and months, and the due date of a return", async () => {
    expect(gstPeriodContaining("2026-08-15", "quarterly")).toEqual({ from: "2026-07-01", to: "2026-09-30" });
    expect(gstPeriodContaining("2026-02-10", "monthly")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(gstPeriodsBetween({ from: "2026-02-10", to: "2026-07-02" }, "quarterly")).toHaveLength(3);
    await expect(gstReturnDueDate("2026-12-31")).resolves.toBe("2027-01-31");
    await expect(gstReturnDueDate("2027-02-15")).resolves.toBe("2027-03-17");
  });
});

