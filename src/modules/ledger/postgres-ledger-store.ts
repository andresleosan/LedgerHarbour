import { sql } from "drizzle-orm";

import type { Database } from "../../db/client";
import type { BusinessId } from "../tenancy/types";
import type { LedgerStore } from "./contract";
import { NotBuiltYet } from "../shared/not-built-yet";

function missing(name: string): never {
  throw new NotBuiltYet(`ledgerStore.${name}`);
}

/**
 * Stub created by Task 0; Task 2 replaces it with the full store. `isLocked` is real because the
 * lock guard of the money and invoice services asks it on every write: with no lock stored yet,
 * the answer is a plain "no".
 */
export function createPostgresLedgerStore(database: Database): LedgerStore {
  return {
    post: async () => missing("post"),
    voidSource: async () => missing("voidSource"),
    listEntries: async () => missing("listEntries"),
    balances: async () => missing("balances"),
    lock: async () => missing("lock"),
    unlock: async () => missing("unlock"),
    async isLocked(businessId: BusinessId, date: string) {
      const result = await database.execute(sql`
        SELECT 1 AS locked FROM period_locks
        WHERE business_id = ${businessId} AND from_date <= ${date}::date AND to_date >= ${date}::date AND unlocked_at IS NULL
        LIMIT 1
      `);
      return (result as unknown as { rows: unknown[] }).rows.length > 0;
    },
  };
}
