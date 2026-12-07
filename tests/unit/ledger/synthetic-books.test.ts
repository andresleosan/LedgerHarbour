import { describe, expect, it } from "vitest";

import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { syntheticBusiness } from "../../helpers/synthetic-books";

describe("synthetic books", () => {
  it("creates a business with the year 2026, a bank and a cash account for each kind", async () => {
    const persistence = createPersistenceContext({ mode: "memory" });
    for (const kind of ["S1", "S2", "C1", "E"] as const) {
      const books = await syntheticBusiness(kind, persistence);
      const year = await persistence.moneyRepository.findYear(books.yearId, books.businessId);
      expect(year).toMatchObject({ startDate: "2026-01-01", endDate: "2026-12-31", status: "open" });
      expect(await persistence.moneyRepository.findAccount(books.bankAccountId, books.businessId)).toMatchObject({ kind: "bank" });
      expect(await persistence.moneyRepository.findAccount(books.cashAccountId, books.businessId)).toMatchObject({ kind: "cash" });
    }
  });

  it("gives the persistence context the new slots", () => {
    const persistence = createPersistenceContext({ mode: "memory" });
    for (const slot of ["ledgerStore", "chartReader", "profileReader", "allocationReader", "allocationWriter", "profileRepository", "ledgerRepository", "purchasesRepository", "bankRepository", "salesRepository", "gstRepository", "yearEndRepository", "payrollRepository", "filingRepository"] as const) {
      expect(persistence[slot], slot).toBeDefined();
    }
  });

  it("throws NotBuiltYet from a repository slot nobody has filled", () => {
    const persistence = createPersistenceContext({ mode: "memory" });
    expect(() => (persistence.filingRepository as unknown as { anything: () => void }).anything()).toThrow("not built yet");
  });
});
