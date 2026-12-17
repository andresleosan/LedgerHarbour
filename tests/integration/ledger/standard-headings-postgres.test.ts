import { describe, expect, it } from "vitest";

import type { AuthIdentity } from "../../../src/modules/auth/auth-provider";
import { createTestDatabase } from "../../../src/db/test-database";
import { addAccount, renameAccount } from "../../../src/modules/ledger/chart-service";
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

  it("an owner's own category: two requests with one name make it once, two names make two, each mapped at its own position", async () => {
    const database = await createTestDatabase();
    try {
      const context = createPersistenceContext({ mode: "postgres", database: database.db });
      const deps = ledgerDepsFrom(context);
      const business = await createApprovedBusiness(context.tenancyRepository, "Own Category Race", owner);
      await ensureStandardHeadings(business.id, "en", owner, deps);

      const same = await Promise.allSettled([
        addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, deps),
        addAccount(business.id, { name: "coffee", parentKey: "expense.office" }, owner, deps),
      ]);
      expect(same.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      expect(same.find((result) => result.status === "rejected")).toMatchObject({ reason: { code: "CONFLICT" } });

      const [tea, milk] = await Promise.all([
        addAccount(business.id, { name: "Tea", parentKey: "expense.office" }, owner, deps),
        addAccount(business.id, { name: "Milk", parentKey: "expense.office" }, owner, deps),
      ]);
      const headings = await deps.headings.listByBusinessId(business.id);
      const map = await deps.repository.listHeadingMap(business.id);
      const own = headings.filter((heading) => heading.position >= 100_020);
      expect(own.map((heading) => heading.displayName).sort()).toEqual(["Coffee", "Milk", "Tea"]);
      expect(new Set(own.map((heading) => heading.position)).size).toBe(3);
      expect(own.every((heading) => map.get(heading.id) === heading.templateValue)).toBe(true);
      expect(own.map((heading) => heading.templateValue)).toEqual(expect.arrayContaining([tea.key, milk.key]));
      expect((await deps.repository.listAccounts(business.id)).filter((account) => account.name.toLowerCase() === "coffee")).toHaveLength(1);
    } finally {
      await database.close();
    }
  }, 60_000);

  it("a failure after the account is written leaves neither the account nor its heading", async () => {
    const database = await createTestDatabase();
    try {
      const context = createPersistenceContext({ mode: "postgres", database: database.db });
      const deps = ledgerDepsFrom(context);
      const business = await createApprovedBusiness(context.tenancyRepository, "Own Category Rollback", owner);
      await ensureStandardHeadings(business.id, "en", owner, deps);
      const broken = { ...deps, repository: { ...deps.repository, setHeadingAccount: async () => { throw new Error("disk full"); } } };
      await expect(addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, broken)).rejects.toThrow();
      expect((await deps.repository.listAccounts(business.id)).some((account) => account.name === "Coffee")).toBe(false);
      expect((await deps.headings.listByBusinessId(business.id)).some((heading) => heading.displayName === "Coffee")).toBe(false);
      await expect(addAccount(business.id, { name: "Coffee", parentKey: "expense.office" }, owner, deps)).resolves.toMatchObject({ name: "Coffee" });
    } finally {
      await database.close();
    }
  }, 60_000);

  it("renaming a standard category renames the name shown when sorting in the same transaction", async () => {
    const database = await createTestDatabase();
    try {
      const context = createPersistenceContext({ mode: "postgres", database: database.db });
      const deps = ledgerDepsFrom(context);
      const business = await createApprovedBusiness(context.tenancyRepository, "Standard Rename", owner);
      await ensureStandardHeadings(business.id, "en", owner, deps);
      await expect(renameAccount(business.id, "expense.office", "Office costs", owner, deps)).resolves.toMatchObject({ name: "Office costs" });
      expect((await deps.headings.listByBusinessId(business.id)).find((heading) => heading.templateValue === "expense.office")?.displayName).toBe("Office costs");
    } finally {
      await database.close();
    }
  }, 60_000);
});
