import { beforeEach, describe, expect, it } from "vitest";

import { LedgerError, type JournalLineInput, type LedgerStore, type PostingInput } from "../../src/modules/ledger/contract";
import type { BusinessId, UserId } from "../../src/modules/tenancy/types";

/**
 * The contract every ledger store must meet, run against the memory store and, from Task 2, the PostgreSQL one.
 * It posts to `expense.motor`, `gst_control` and `trade_creditors`; `journal_lines.account_key` references
 * `accounts.key` in PostgreSQL, so that fixture must create those accounts (and any `bank:<id>` key) first.
 */
export interface LedgerStoreFixture {
  store: LedgerStore;
  businessId: BusinessId;
  /** A user with access to the business, for lock and unlock. */
  actorId: UserId;
  close?: () => Promise<void>;
}

const purchaseLines = (expensePence: number, gstPence: number): JournalLineInput[] => [
  { account: "expense.motor", debitPence: expensePence, creditPence: 0, gstTreatment: "standard", gstSide: "purchase" },
  { account: "gst_control", debitPence: gstPence, creditPence: 0 },
  { account: "trade_creditors", debitPence: 0, creditPence: expensePence + gstPence },
];

/**
 * The behaviour of `post`, `voidSource` and the locks, fixed for every store (plan, Task 0).
 * The memory store runs it in tests/unit/ledger/contract.test.ts; Task 2 runs it unchanged
 * against the PostgreSQL store with a factory that creates a business, an owner and a store.
 */
export function describeLedgerStoreContract(name: string, create: () => Promise<LedgerStoreFixture>): void {
  describe(`ledger store contract: ${name}`, () => {
    let fixture: LedgerStoreFixture;
    const posting = (overrides: Partial<PostingInput> = {}): PostingInput => ({
      businessId: fixture.businessId,
      sourceKind: "purchase_invoice",
      sourceId: "invoice-1",
      date: "2026-02-10",
      narrative: "Fuel",
      lines: purchaseLines(10000, 500),
      ...overrides,
    });

    beforeEach(async () => {
      fixture = await create();
      return async () => fixture.close?.();
    });

    it("posts a purchase once and returns the same entry when retried", async () => {
      const first = await fixture.store.post(posting());
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({ version: 1, postingKey: "purchase_invoice:invoice-1:1", reversesEntryId: null });
      const again = await fixture.store.post(posting());
      expect(again.map((entry) => entry.id)).toEqual([first[0].id]);
      expect(await fixture.store.listEntries(fixture.businessId, {})).toHaveLength(1);
    });

    it("reverses a changed posting and writes the next version; balances reflect only the new one", async () => {
      const [original] = await fixture.store.post(posting());
      await fixture.store.post(posting({ lines: purchaseLines(9000, 500) }));
      const entries = await fixture.store.listEntries(fixture.businessId, { sourceKind: "purchase_invoice", sourceId: "invoice-1" });
      expect(entries).toHaveLength(3);
      const reversal = entries.find((entry) => entry.reversesEntryId !== null);
      expect(reversal?.reversesEntryId).toBe(original.id);
      expect(entries.find((entry) => entry.version === 2 && entry.reversesEntryId === null)).toBeDefined();
      const balances = await fixture.store.balances(fixture.businessId, { to: "2026-12-31" });
      expect(balances.get("expense.motor")).toBe(9000);
      expect(balances.get("gst_control")).toBe(500);
      expect(balances.get("trade_creditors")).toBe(-9500);
    });

    it("refuses an unbalanced entry", async () => {
      const lines: JournalLineInput[] = [
        { account: "expense.motor", debitPence: 10000, creditPence: 0 },
        { account: "trade_creditors", debitPence: 0, creditPence: 9999 },
      ];
      await expect(fixture.store.post(posting({ lines }))).rejects.toMatchObject({ code: "UNBALANCED" });
      await expect(fixture.store.post(posting({ lines }))).rejects.toBeInstanceOf(LedgerError);
    });

    it("refuses an entry with no lines", async () => {
      await expect(fixture.store.post(posting({ lines: [] }))).rejects.toMatchObject({ code: "EMPTY_ENTRY" });
    });

    it("refuses a post in a locked period, and a void writes its reversal in the open period", async () => {
      await fixture.store.post(posting());
      await fixture.store.lock(fixture.businessId, { from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "GST return filed" }, fixture.actorId);
      await expect(fixture.store.post(posting({ sourceId: "invoice-2" }))).rejects.toMatchObject({ code: "PERIOD_LOCKED" });
      expect(await fixture.store.isLocked(fixture.businessId, "2026-02-10")).toBe(true);
      expect(await fixture.store.isLocked(fixture.businessId, "2026-04-01")).toBe(false);

      const reversals = await fixture.store.voidSource(fixture.businessId, "purchase_invoice", "invoice-1", "2026-04-02");
      expect(reversals).toHaveLength(1);
      expect(reversals[0].date).toBe("2026-04-02");
      expect((await fixture.store.balances(fixture.businessId, { to: "2026-03-31" })).get("expense.motor")).toBe(10000);
      expect((await fixture.store.balances(fixture.businessId, { to: "2026-12-31" })).get("expense.motor")).toBe(0);
    });

    it("unlocks a period so it accepts posts again", async () => {
      await fixture.store.lock(fixture.businessId, { from: "2026-01-01", to: "2026-01-31", kind: "month", reason: "Month closed" }, fixture.actorId);
      await fixture.store.unlock(fixture.businessId, { from: "2026-01-01", to: "2026-01-31" }, "Correction", fixture.actorId);
      expect(await fixture.store.isLocked(fixture.businessId, "2026-01-15")).toBe(false);
      await expect(fixture.store.post(posting({ date: "2026-01-15" }))).resolves.toHaveLength(1);
    });

    it("voids a source with no live entry as a no-op", async () => {
      expect(await fixture.store.voidSource(fixture.businessId, "purchase_invoice", "never-posted", "2026-02-01")).toEqual([]);
    });
  });
}
