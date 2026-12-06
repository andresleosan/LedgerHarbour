import { describe, expect, it } from "vitest";

import { recordCorrection } from "../../../src/modules/gst/corrections";
import { createMemoryGstRepository } from "../../../src/modules/gst/repository";
import { computeGstReturn } from "../../../src/modules/gst/return";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import type { OnboardingRepository } from "../../../src/modules/tenancy/business-service";
import type { UserId } from "../../../src/modules/tenancy/types";
import { BUSINESS, fakeAllocations, gstProfiles, postAll, purchaseInvoice, saleInvoice } from "../../helpers/synthetic/gst";

const actor = "actor-1" as UserId;

function setup(frequency: "quarterly" | "monthly" = "quarterly") {
  const ledger = createMemoryLedgerStore();
  const audit: Array<{ type: string; metadata?: Record<string, unknown> }> = [];
  const tenancy = { appendAuditEvent: async (event: { type: string; metadata?: Record<string, unknown> }) => { audit.push(event); return event; } } as unknown as OnboardingRepository;
  const deps = { ledger, profiles: gstProfiles({ frequency }), allocations: fakeAllocations(), repository: createMemoryGstRepository(), tenancy };
  return { ledger, deps, audit };
}
const correction = (gstEffectPence: number, overrides: Record<string, unknown> = {}) => ({
  originalPeriod: { from: "2026-01-01", to: "2026-03-31" }, description: "Fuel invoice GST not claimed", gstEffectPence, box: 7 as const, date: "2026-05-10", ...overrides,
});

describe("recordCorrection (GST-8)", () => {
  it("carries 25000 on a quarterly return to the current return and counts it in that return", async () => {
    const { ledger, deps, audit } = setup();
    // The original quarter claimed 3000 on a 6000-GST error: the correction lowers what is payable by 25000.
    const stored = await recordCorrection(BUSINESS, correction(-25_000), actor, deps);
    expect(stored).toMatchObject({ route: "current_return", carriedPeriodFrom: "2026-04-01", carriedPeriodTo: "2026-06-30", box: 7, gstEffectPence: -25_000 });
    expect(stored.journalEntryId).not.toBeNull();
    expect((await computeGstReturn(BUSINESS, { from: "2026-04-01", to: "2026-06-30" }, deps)).boxes[6]).toBe(25_000);
    expect((await computeGstReturn(BUSINESS, { from: "2026-01-01", to: "2026-03-31" }, deps)).boxes[6]).toBe(0);
    expect(audit.map((event) => event.type)).toEqual(["gst_correction_recorded"]);
    expect(await ledger.balances(BUSINESS, { to: "2026-12-31" })).toEqual(new Map([["gst_control", -25_000 * -1], ["suspense", -25_000]]));
  });

  it("25001 is not carried: it is stored awaiting Revenue Jersey with the disclosure figures", async () => {
    const { ledger, deps } = setup();
    await postAll(ledger, [saleInvoice("s1", "2026-02-10", "standard", 100_000, 5_000)]);
    const stored = await recordCorrection(BUSINESS, correction(25_001, { box: 6 }), actor, deps);
    expect(stored).toMatchObject({ route: "revenue_jersey", carriedPeriodFrom: null, journalEntryId: null });
    expect(stored.disclosure).toMatchObject({ status: "awaiting_revenue_jersey", box: 6, figureInBooksPence: 5_000, gstEffectPence: 25_001, correctedFigurePence: 30_001, limitPence: 25_000 });
    expect((await computeGstReturn(BUSINESS, { from: "2026-04-01", to: "2026-06-30" }, deps)).boxes.every((box) => box === 0)).toBe(true);
    expect(await deps.repository.list(BUSINESS, { route: "revenue_jersey" })).toHaveLength(1);
  });

  it("monthly: 8300 is carried, 8301 is not", async () => {
    const monthly = setup("monthly");
    const small = await recordCorrection(BUSINESS, correction(8_300, { originalPeriod: { from: "2026-03-01", to: "2026-03-31" }, date: "2026-04-10" }), actor, monthly.deps);
    expect(small.route).toBe("current_return");
    expect(small.carriedPeriodFrom).toBe("2026-04-01");
    expect(small.carriedPeriodTo).toBe("2026-04-30");
    const large = await recordCorrection(BUSINESS, correction(8_301, { originalPeriod: { from: "2026-03-01", to: "2026-03-31" }, date: "2026-04-10" }), actor, monthly.deps);
    expect(large.route).toBe("revenue_jersey");
  });

  it("refuses a nonsense correction and a correction dated in a locked period", async () => {
    const { ledger, deps } = setup();
    await expect(recordCorrection(BUSINESS, correction(0), actor, deps)).rejects.toMatchObject({ code: "INVALID_CORRECTION" });
    await expect(recordCorrection(BUSINESS, correction(100, { box: 3 }), actor, deps)).rejects.toMatchObject({ code: "INVALID_CORRECTION" });
    await ledger.lock(BUSINESS, { from: "2026-04-01", to: "2026-06-30", kind: "gst_period", reason: "filed" }, actor);
    await expect(recordCorrection(BUSINESS, correction(100), actor, deps)).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
    expect(await deps.repository.list(BUSINESS)).toHaveLength(0);
  });

  it("a purchase-side correction on box 7 raising payable reduces the claim", async () => {
    const { ledger, deps } = setup();
    await postAll(ledger, [purchaseInvoice("p1", "2026-05-02", "standard", 100_000, 5_000)]);
    await recordCorrection(BUSINESS, correction(1_000), actor, deps);
    expect((await computeGstReturn(BUSINESS, { from: "2026-04-01", to: "2026-06-30" }, deps)).boxes[6]).toBe(4_000);
  });
});
