import { describe, expect, it } from "vitest";

import type { Database } from "../../../src/db/client";
import { createTestDatabase } from "../../../src/db/test-database";
import { createPostgresLedgerStore } from "../../../src/modules/ledger/postgres-ledger-store";
import type { BusinessId } from "../../../src/modules/tenancy/types";

describe("PostgreSQL ledger store stub", () => {
  it("answers isLocked from period_locks and leaves the rest to the ledger task", async () => {
    const { db, execute, close } = await createTestDatabase();
    try {
      const store = createPostgresLedgerStore(db as unknown as Database);
      const businessId = "business-stub" as BusinessId;
      expect(await store.isLocked(businessId, "2026-02-10")).toBe(false);
      await execute(`
        INSERT INTO users (id, provider_id, email, normalized_email, display_name) VALUES ('stub-user', 'stub-provider', 'stub@example.test', 'stub@example.test', 'Stub');
        INSERT INTO businesses (id, name, normalized_search_name, created_by, status, is_active) VALUES ('business-stub', 'Stub', 'stub', 'stub-user', 'active', true);
        INSERT INTO memberships (id, user_id, business_id, role, is_active, status) VALUES ('stub-membership', 'stub-user', 'business-stub', 'owner_admin', true, 'active');
        INSERT INTO period_locks (id, business_id, from_date, to_date, kind, reason, locked_by) VALUES ('lock-1', 'business-stub', '2026-01-01', '2026-03-31', 'gst_period', 'filed', 'stub-user');
      `);
      expect(await store.isLocked(businessId, "2026-02-10")).toBe(true);
      expect(await store.isLocked(businessId, "2026-04-01")).toBe(false);
      await expect(store.post({ businessId, sourceKind: "movement", sourceId: "m", date: "2026-04-01", narrative: "x", lines: [] })).rejects.toThrow("not built yet");
    } finally {
      await close();
    }
  }, 30_000);
});
