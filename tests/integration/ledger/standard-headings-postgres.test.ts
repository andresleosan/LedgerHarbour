import { describe, expect, it } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { createTestDatabase } from "../../../src/db/test-database";
import { ledgerDepsFrom } from "../../../src/modules/ledger/ledger-deps";
import { ensureStandardHeadings } from "../../../src/modules/ledger/standard-headings";
import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

const owner: AuthIdentity = { provider: "firebase", providerUserId: "standard-race", email: "standard-race@example.com", displayName: "Owner", emailVerified: true };

describe("standard categories in PostgreSQL", () => {
  it("two requests at once create one set, all mapped", async () => {
    const database = await createTestDatabase();
    try {
      const context = createPersistenceContext({ mode: "postgres", database: database.db });
      const deps = ledgerDepsFrom(context);
      const business = await createApprovedBusiness(context.tenancyRepository, "Standard Race", owner);
      const results = await Promise.all([ensureStandardHeadings(business.id, "en", owner, deps), ensureStandardHeadings(business.id, "en", owner, deps)]);
      const headings = await deps.headings.listByBusinessId(business.id);
      expect(headings).toHaveLength(20);
      expect(results.map((result) => result.created).sort((left, right) => left - right)).toEqual([0, 20]);
      const map = await deps.repository.listHeadingMap(business.id);
      expect(headings.every((heading) => map.get(heading.id) === heading.templateValue)).toBe(true);
    } finally {
      await database.close();
    }
  }, 60_000);
});
