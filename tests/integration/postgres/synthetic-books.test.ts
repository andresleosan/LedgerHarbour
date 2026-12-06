import { describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { syntheticBusiness } from "../../helpers/synthetic-books";

describe("synthetic books in PostgreSQL mode", () => {
  it("creates the year, bank and cash account for a business", async () => {
    const database = await createTestDatabase();
    try {
      const persistence = createPersistenceContext({ mode: "postgres", database: database.db });
      const books = await syntheticBusiness("S2", persistence);
      expect(await persistence.moneyRepository.findYear(books.yearId, books.businessId)).toMatchObject({ startDate: "2026-01-01", endDate: "2026-12-31" });
      expect(await persistence.moneyRepository.findAccount(books.bankAccountId, books.businessId)).toMatchObject({ kind: "bank" });
      expect(await persistence.moneyRepository.findAccount(books.cashAccountId, books.businessId)).toMatchObject({ kind: "cash" });
    } finally {
      await database.close();
    }
  }, 30_000);
});
