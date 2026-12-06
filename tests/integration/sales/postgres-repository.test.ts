import { randomUUID } from "node:crypto";

import { createTestDatabase } from "../../../src/db/test-database";
import { createPostgresSalesRepository } from "../../../src/modules/sales/postgres-repository";
import { createApprovedBusiness } from "../../helpers/business-fixtures";
import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { describeSalesRepositoryContract } from "../../unit/sales/repository-contract";

describeSalesRepositoryContract("postgres", async () => {
  const database = await createTestDatabase();
  const context = createPersistenceContext({ mode: "postgres", database: database.db });
  const suffix = randomUUID().slice(0, 8);
  const business = (label: string) => createApprovedBusiness(context.tenancyRepository, `Sales ${label} ${suffix}`, {
    providerUserId: `sales-${label}-${suffix}`, email: `sales-${label}-${suffix}@example.test`, displayName: `Sales ${label}`, emailVerified: true,
  });
  const [first, second] = [await business("one"), await business("two")];
  for (const { id } of [first, second]) {
    // journal_lines and invoice lines reference accounts by key; the chart seeding belongs to the ledger task.
    await database.execute(`INSERT INTO accounts (id, business_id, key, name, type, report_line) VALUES ('${randomUUID()}', '${id}', 'income.sales', 'Sales', 'income', 'income.turnover');`);
  }
  return { repository: createPostgresSalesRepository(database.db), businessId: first.id, otherBusinessId: second.id, close: database.close };
});
