import { describe, expect, it } from "vitest";

import { createMemoryGstRepository } from "../../../src/modules/gst/repository";
import { createGstInboxSource, createGstPeriodsFiledCheck, registration } from "../../../src/modules/gst/registration";
import { defaultProfile } from "../../../src/modules/profile/contract";
import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import type { StoredPeriod } from "../../../src/modules/profile/repository";
import type { UserId } from "../../../src/modules/tenancy/types";
import { BUSINESS, fakeAllocations, gstProfiles } from "../../helpers/synthetic/gst";

const actor = "actor" as UserId;
/** A stored GST obligation period, only the fields the GST module reads; `filedOn` null means approved but not filed. */
const returnRecord = (periodEnd: string, filedOn: string | null) => ({ kind: "gst_return", periodEnd, filedOn }) as StoredPeriod;
const obligationsOf = (rows: StoredPeriod[]) => ({ listPeriods: async () => rows });

describe("gst registration", () => {
  it("close check gst_periods_filed: open until each period's last day is locked", async () => {
    const ledger = createMemoryLedgerStore();
    const check = createGstPeriodsFiledCheck({ ledger, profiles: gstProfiles({ from: "2026-01-01" }) });
    const year = { from: "2026-01-01", to: "2026-12-31" };
    expect(await check.run(BUSINESS, year)).toMatchObject({ status: "open" });
    for (const [from, to] of [["2026-01-01", "2026-03-31"], ["2026-04-01", "2026-06-30"], ["2026-07-01", "2026-09-30"]]) {
      await ledger.lock(BUSINESS, { from: from!, to: to!, kind: "gst_period", reason: "filed" }, actor);
    }
    const partly = await check.run(BUSINESS, year);
    expect(partly.status).toBe("open");
    expect(partly.detail).toContain("2026-10-01 to 2026-12-31");
    await ledger.lock(BUSINESS, { from: "2026-10-01", to: "2026-12-31", kind: "gst_period", reason: "filed" }, actor);
    expect((await check.run(BUSINESS, year)).status).toBe("done");
  });

  it("close check gst_periods_filed: a return recorded as filed counts without locking its period; an approved one does not", async () => {
    const ledger = createMemoryLedgerStore();
    const year = { from: "2026-01-01", to: "2026-12-31" };
    await ledger.lock(BUSINESS, { from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "filed" }, actor);
    const recorded = [returnRecord("2026-06-30", "2026-07-20"), returnRecord("2026-09-30", "2026-10-20"), returnRecord("2026-12-31", null)];
    const partly = await createGstPeriodsFiledCheck({ ledger, profiles: gstProfiles({ from: "2026-01-01" }), obligations: obligationsOf(recorded) }).run(BUSINESS, year);
    expect(partly).toMatchObject({ status: "open", detail: "GST returns not filed: 2026-10-01 to 2026-12-31." });
    recorded[2] = returnRecord("2026-12-31", "2027-01-20");
    expect((await createGstPeriodsFiledCheck({ ledger, profiles: gstProfiles({ from: "2026-01-01" }), obligations: obligationsOf(recorded) }).run(BUSINESS, year)).status).toBe("done");
    expect(await ledger.isLocked(BUSINESS, "2026-12-31")).toBe(false);
  });

  it("inbox: a return recorded as filed is no longer asked for", async () => {
    const source = createGstInboxSource({ ledger: createMemoryLedgerStore(), profiles: gstProfiles({ from: "2026-01-01" }), allocations: fakeAllocations(), repository: createMemoryGstRepository(), obligations: obligationsOf([returnRecord("2026-12-31", "2027-01-15")]) }, () => "2027-01-20");
    expect((await source.list(BUSINESS, actor)).map((item) => item.dueDate)).toEqual(["2026-10-31", "2026-07-31"]);
  });

  it("close check is not applicable when the business is not registered", async () => {
    const check = createGstPeriodsFiledCheck({ ledger: createMemoryLedgerStore(), profiles: { profileAt: async () => defaultProfile() } });
    expect((await check.run(BUSINESS, { from: "2026-01-01", to: "2026-12-31" })).status).toBe("not_applicable");
  });

  it("inbox: the two latest ended periods not filed, then corrections awaiting Revenue Jersey", async () => {
    const ledger = createMemoryLedgerStore();
    const repository = createMemoryGstRepository();
    const source = createGstInboxSource({ ledger, profiles: gstProfiles({ from: "2026-01-01" }), allocations: fakeAllocations(), repository }, () => "2027-01-20");
    const first = await source.list(BUSINESS, actor);
    expect(first.map((item) => item.dueDate)).toEqual(["2027-01-31", "2026-10-31"]);
    expect(first.map((item) => item.urgency)).toEqual([2, 3]);
    await ledger.lock(BUSINESS, { from: "2026-10-01", to: "2026-12-31", kind: "gst_period", reason: "filed" }, actor);
    expect((await source.list(BUSINESS, actor)).map((item) => item.dueDate)).toEqual(["2026-10-31", "2026-07-31"]);
    await repository.add({ businessId: BUSINESS, originalPeriodFrom: "2026-01-01", originalPeriodTo: "2026-03-31", description: "Big error", gstEffectPence: 50_000, box: 6, route: "revenue_jersey", carriedPeriodFrom: null, carriedPeriodTo: null, disclosure: {}, journalEntryId: null, createdBy: null });
    expect((await source.list(BUSINESS, actor)).some((item) => item.kind === "gst_disclosure")).toBe(true);
  });

  it("inbox is empty for a business that is not registered, and the nav item shows only when registered", async () => {
    const source = createGstInboxSource({ ledger: createMemoryLedgerStore(), profiles: { profileAt: async () => defaultProfile() }, allocations: fakeAllocations(), repository: createMemoryGstRepository() });
    expect(await source.list(BUSINESS, actor)).toEqual([]);
    const [nav] = registration.navItems;
    expect(nav!.visible(defaultProfile())).toBe(false);
    expect(nav!.visible({ ...defaultProfile(), gst: { ...defaultProfile().gst, registered: true } })).toBe(true);
  });
});
