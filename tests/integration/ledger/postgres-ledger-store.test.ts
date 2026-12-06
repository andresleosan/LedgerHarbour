import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { Database } from "../../../src/db/client";
import { createTestDatabase } from "../../../src/db/test-database";
import { createPostgresLedgerStore } from "../../../src/modules/ledger/postgres-ledger-store";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { describeLedgerStoreContract } from "../../helpers/ledger-store-contract";

type TestDb = Awaited<ReturnType<typeof createTestDatabase>>;
const rowsOf = <T>(result: unknown): T[] => (result as Array<{ rows: T[] }>)[0].rows;

const shared: { database: Promise<TestDb> | null } = { database: null };
const sharedDatabase = () => (shared.database ??= createTestDatabase());
beforeAll(async () => { await sharedDatabase(); }, 90_000);
afterAll(async () => { if (shared.database) await (await shared.database).close(); });

/** A business and an owner in the shared in-process database, plus the one account the contract posts to that the standard chart lacks. */
async function postgresFixture() {
  const { db, execute } = await sharedDatabase();
  const suffix = randomUUID().slice(0, 8);
  const businessId = `business-${suffix}` as BusinessId;
  const actorId = `user-${suffix}` as UserId;
  await execute(`
    INSERT INTO users (id, provider_id, email, normalized_email, display_name) VALUES ('${actorId}', 'provider-${suffix}', '${suffix}@example.test', '${suffix}@example.test', 'Ledger');
    INSERT INTO businesses (id, name, normalized_search_name, created_by, status, is_active) VALUES ('${businessId}', 'Ledger ${suffix}', 'ledger ${suffix}', '${actorId}', 'active', true);
    INSERT INTO memberships (id, user_id, business_id, role, is_active, status) VALUES ('membership-${suffix}', '${actorId}', '${businessId}', 'owner_admin', true, 'active');
    INSERT INTO accounts (id, business_id, key, name, type, report_line) VALUES ('account-motor-${suffix}', '${businessId}', 'expense.motor', 'Motor', 'expense', 'expenses.motor');
  `);
  return { db: db as unknown as Database, execute, businessId, actorId };
}

describeLedgerStoreContract("postgres", async () => {
  const { db, businessId, actorId } = await postgresFixture();
  return { store: createPostgresLedgerStore(db), businessId, actorId };
});

describe("PostgreSQL ledger store", () => {
  it("creates the standard and bank accounts it posts to, and refuses an unknown one", async () => {
    const { db, execute, businessId: BUSINESS, actorId: ACTOR } = await postgresFixture();
    {
      const store = createPostgresLedgerStore(db);
      await execute(`
        INSERT INTO financial_years (id, business_id, start_date, end_date, status) VALUES ('year-1', '${BUSINESS}', '2026-01-01', '2026-12-31', 'open');
        INSERT INTO money_accounts (id, business_id, name, kind, sheet_name, is_active) VALUES ('bank-1', '${BUSINESS}', 'Main bank', 'bank', 'Main Bank', true);
      `);
      const base = { businessId: BUSINESS, sourceKind: "movement" as const, sourceId: "m1", date: "2026-02-01", narrative: "Fees" };
      await store.post({ ...base, lines: [
        { account: "expense.payment_fees", debitPence: 250, creditPence: 0 },
        { account: "bank:bank-1", debitPence: 0, creditPence: 250 },
      ] });
      const accountRows = rowsOf<{ key: string; name: string; parent_key: string | null }>(await execute(`SELECT key, name, parent_key FROM accounts WHERE business_id = '${BUSINESS}' ORDER BY key`));
      expect(accountRows.map((row) => row.key)).toEqual(expect.arrayContaining(["bank:bank-1", "expense.bank_charges", "expense.payment_fees"]));
      expect(accountRows.find((row) => row.key === "bank:bank-1")?.name).toBe("Main bank");
      expect(accountRows.find((row) => row.key === "expense.payment_fees")?.parent_key).toBe("expense.bank_charges");
      await expect(store.post({ ...base, sourceId: "m2", lines: [
        { account: "expense.nowhere", debitPence: 100, creditPence: 0 },
        { account: "bank:bank-1", debitPence: 0, creditPence: 100 },
      ] })).rejects.toMatchObject({ code: "UNKNOWN_ACCOUNT" });
      await expect(store.post({ ...base, sourceId: "m3", lines: [
        { account: "bank:missing", debitPence: 100, creditPence: 0 },
        { account: "bank:bank-1", debitPence: 0, creditPence: 100 },
      ] })).rejects.toMatchObject({ code: "UNKNOWN_ACCOUNT" });
    }
  }, 30_000);

  it("keeps the lock history when part of a lock is released", async () => {
    const { db, execute, businessId: BUSINESS, actorId: ACTOR } = await postgresFixture();
    {
      const store = createPostgresLedgerStore(db);
      const businessId = BUSINESS;
      await store.lock(businessId, { from: "2026-01-01", to: "2026-03-31", kind: "gst_period", reason: "Filed" }, ACTOR);
      await store.unlock(businessId, { from: "2026-02-01", to: "2026-02-28" }, "Correction", ACTOR);
      expect(await store.isLocked(businessId, "2026-01-31")).toBe(true);
      expect(await store.isLocked(businessId, "2026-02-10")).toBe(false);
      expect(await store.isLocked(businessId, "2026-03-01")).toBe(true);
      const rows = rowsOf<{ released: boolean; unlock_reason: string | null }>(await execute(`SELECT unlocked_at IS NOT NULL AS released, unlock_reason FROM period_locks WHERE business_id = '${BUSINESS}' ORDER BY from_date`));
      expect(rows).toHaveLength(3);
      expect(rows.filter((row) => row.released)).toEqual([{ released: true, unlock_reason: "Correction" }]);
    }
  }, 30_000);
});
