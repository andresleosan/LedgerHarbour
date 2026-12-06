import { describe, expect, it } from "vitest";

import { createMemoryLedgerStore } from "../../../src/modules/ledger/memory-ledger-store";
import { createStandardChartReader } from "../../../src/modules/ledger/standard-chart";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";

const businessId = "business-memory-ledger" as BusinessId;
const other = "business-other-ledger" as BusinessId;
const actor = "user-memory-ledger" as UserId;
const entry = (sourceId: string, date = "2026-03-01") => ({
  businessId,
  sourceKind: "movement" as const,
  sourceId,
  date,
  narrative: "Fuel",
  lines: [
    { account: "expense.motor_fuel", debitPence: 1000, creditPence: 0 },
    { account: "bank:b1", debitPence: 0, creditPence: 1000 },
  ],
});

describe("memory ledger store", () => {
  it("keeps businesses apart", async () => {
    const store = createMemoryLedgerStore();
    await store.post(entry("m1"));
    expect(await store.listEntries(other, {})).toEqual([]);
    expect((await store.balances(other, { to: "2026-12-31" })).size).toBe(0);
    await store.lock(businessId, { from: "2026-01-01", to: "2026-12-31", kind: "year", reason: "closed" }, actor);
    expect(await store.isLocked(other, "2026-03-01")).toBe(false);
  });

  it("refuses an account outside the chart when a chart is given, but accepts bank accounts", async () => {
    const store = createMemoryLedgerStore({ chart: createStandardChartReader() });
    await expect(store.post({ ...entry("m2"), lines: [{ account: "expense.nonsense", debitPence: 1, creditPence: 0 }, { account: "bank:b1", debitPence: 0, creditPence: 1 }] })).rejects.toMatchObject({ code: "UNKNOWN_ACCOUNT" });
    await expect(store.post(entry("m3"))).resolves.toHaveLength(1);
  });

  it("refuses a line with both sides, a negative amount or a fraction", async () => {
    const store = createMemoryLedgerStore();
    for (const line of [{ debitPence: 5, creditPence: 5 }, { debitPence: -5, creditPence: 0 }, { debitPence: 0.5, creditPence: 0 }, { debitPence: 0, creditPence: 0 }]) {
      await expect(store.post({ ...entry("m4"), lines: [{ account: "a", ...line }, { account: "b", debitPence: 0, creditPence: 5 }] })).rejects.toMatchObject({ code: "UNBALANCED" });
    }
  });

  it("reposts a voided source as a new version and filters entries", async () => {
    const store = createMemoryLedgerStore();
    await store.post(entry("m5"));
    await store.voidSource(businessId, "movement", "m5", "2026-03-02");
    const [again] = await store.post(entry("m5"));
    expect(again.version).toBe(2);
    expect(await store.listEntries(businessId, { account: "bank:b1", from: "2026-03-01", to: "2026-03-31", sourceKind: "movement" })).toHaveLength(3);
    expect((await store.balances(businessId, { to: "2026-12-31" })).get("bank:b1")).toBe(-1000);
  });

  it("unlocking part of a lock leaves the rest locked", async () => {
    const store = createMemoryLedgerStore();
    await store.lock(businessId, { from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "filed" }, actor);
    await store.unlock(businessId, { from: "2026-02-01", to: "2026-02-28" }, "fix", actor);
    expect(await store.isLocked(businessId, "2026-01-31")).toBe(true);
    expect(await store.isLocked(businessId, "2026-02-15")).toBe(false);
    expect(await store.isLocked(businessId, "2026-03-01")).toBe(true);
  });

  it("a revised entry whose original date is locked reverses on the new date", async () => {
    const store = createMemoryLedgerStore();
    await store.post(entry("m6", "2026-02-10"));
    await store.lock(businessId, { from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "filed" }, actor);
    const written = await store.post(entry("m6", "2026-04-05"));
    expect(written[0].date).toBe("2026-04-05");
    expect(written[0].reversesEntryId).not.toBeNull();
  });
});
