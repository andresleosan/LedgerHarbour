import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { LedgerError } from "../../../src/modules/ledger/contract";
import { OnboardingError, ONBOARDING_ERROR_CODES } from "../../../src/modules/tenancy/business-service";
import { createPostgresInvoiceRepository } from "../../../src/modules/invoices/postgres-invoice-repository";
import { createPostgresMoneyRepository } from "../../../src/modules/accounting/postgres-money-repository";
import { createPostgresOnboardingRepository } from "../../../src/modules/tenancy/postgres-tenancy-repository";

let database: Awaited<ReturnType<typeof createTestDatabase>>;
beforeAll(async () => { database = await createTestDatabase(); }, 60_000);
afterAll(async () => { await database.close(); });

describe("errors thrown inside a PostgreSQL tenancy transaction", () => {
  it("keeps a module's own error as it was, not a repository conflict", async () => {
    const tenancy = createPostgresOnboardingRepository(database.db);
    const refusal = await tenancy.transaction(async () => { throw new LedgerError("PERIOD_LOCKED"); }).catch((error) => error);
    expect(refusal).toBeInstanceOf(LedgerError);
    expect(refusal).toMatchObject({ code: "PERIOD_LOCKED" });
  });

  it("keeps a ledger refusal through the invoice and money transactions too, whatever its code", async () => {
    for (const code of ["PERIOD_LOCKED", "UNBALANCED"] as const) {
      const transactions = [
        createPostgresInvoiceRepository(database.db).transaction,
        createPostgresMoneyRepository(database.db).transaction,
        createPostgresOnboardingRepository(database.db).transaction,
      ];
      for (const transaction of transactions) {
        const refusal = await transaction(async () => { throw new LedgerError(code); }).catch((error: unknown) => error);
        expect(refusal).toBeInstanceOf(LedgerError);
        expect(refusal).toMatchObject({ code });
      }
    }
  });

  it("still turns a database error into a repository conflict", async () => {
    const tenancy = createPostgresOnboardingRepository(database.db);
    const refusal = await tenancy.transaction(async (inner) => { await inner.findBusiness("not-a-business" as never); throw Object.assign(new Error("duplicate"), { code: "23505" }); }).catch((error) => error);
    expect(refusal).toBeInstanceOf(OnboardingError);
    expect(refusal).toMatchObject({ code: ONBOARDING_ERROR_CODES.REPOSITORY_CONFLICT });
  });
});
