import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { createPersistenceContext, getPersistenceContext, resetPersistenceContextForTests, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { addDays } from "../../../src/modules/profile/dates";
import { profileInbox } from "../../../src/modules/profile/registration";
import { listObligationPeriods, listObligationPeriodsFor, setObligationStatus } from "../../../src/modules/profile/service";
import { resolveOnboardingActor } from "../../../src/modules/tenancy/business-service";
import { createApprovedBusiness } from "../../helpers/business-fixtures";
import { profileDepsFor } from "../../helpers/synthetic/profile";
import { syntheticBusiness } from "../../helpers/synthetic-books";

async function contextFor(mode: "memory" | "postgres"): Promise<{ persistence: PersistenceContext; close: () => Promise<void> }> {
  if (mode === "memory") return { persistence: createPersistenceContext({ mode: "memory" }), close: async () => {} };
  const database = await createTestDatabase();
  return { persistence: createPersistenceContext({ mode: "postgres", database: database.db }), close: () => database.close() };
}

describe.each(["memory", "postgres"] as const)("a new business's deadlines (%s mode)", (mode) => {
  let persistence: PersistenceContext;
  let close: () => Promise<void>;
  beforeAll(async () => { ({ persistence, close } = await contextFor(mode)); }, 60_000);
  afterAll(async () => { await close(); });

  const withMoney = (today?: string) => ({ ...profileDepsFor(persistence, today), money: persistence.moneyRepository });

  it("lists nothing that fell due before the day the business was activated, though the default profile produces some", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const deps = withMoney();
    const activated = (await persistence.tenancyRepository.findBusiness(books.businessId))!.activatedAt!.slice(0, 10);
    const range = { from: addDays(activated, -60), to: addDays(activated, 30) };
    const all = await listObligationPeriods(books.businessId, range, deps);
    expect(all.some((period) => period.dueDate < activated), "the default profile does produce earlier Class 2 months").toBe(true);

    const shown = await listObligationPeriodsFor(books.businessId, books.ownerId, range, deps);
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.every((period) => period.dueDate >= activated)).toBe(true);
  }, 60_000);

  it("lists nothing due before the first financial year starts, and keeps an earlier deadline the owner has already acted on", async () => {
    const suffix = randomUUID().slice(0, 8);
    const identity = { providerUserId: `late-year-${suffix}`, email: `late-year-${suffix}@example.test`, displayName: "Late year owner", emailVerified: true };
    const business = await createApprovedBusiness(persistence.tenancyRepository, `Late year ${suffix}`, identity);
    const books = { businessId: business.id, ownerId: await resolveOnboardingActor(persistence.tenancyRepository, identity) };
    const deps = withMoney();
    const activated = (await persistence.tenancyRepository.findBusiness(books.businessId))!.activatedAt!.slice(0, 10);
    // More than 31 days, so a monthly deadline always falls between activation and the year start.
    const yearStart = addDays(activated, 35);
    const created = await persistence.moneyRepository.createYear({ id: randomUUID(), businessId: books.businessId, startDate: yearStart, endDate: addDays(yearStart, 364), status: "open", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    expect(created.startDate).toBe(yearStart);
    const range = { from: activated, to: addDays(activated, 120) };
    const all = await listObligationPeriods(books.businessId, range, deps);
    const early = all.find((period) => period.dueDate < yearStart);
    expect(early, "an obligation falls between activation and the year start").toBeDefined();
    expect((await listObligationPeriodsFor(books.businessId, books.ownerId, range, deps)).every((period) => period.dueDate >= yearStart)).toBe(true);

    await setObligationStatus(books.businessId, early!.kind, early!.periodKey, "ready_to_review", { actorId: books.ownerId }, deps);
    const after = await listObligationPeriodsFor(books.businessId, books.ownerId, range, deps);
    expect(after.some((period) => period.kind === early!.kind && period.periodKey === early!.periodKey)).toBe(true);
  }, 60_000);
});

describe("the inbox of a business on its first day", () => {
  it("shows no overdue deadline", async () => {
    delete process.env.PERSISTENCE_MODE;
    await resetPersistenceContextForTests();
    const persistence = getPersistenceContext();
    const books = await syntheticBusiness("S1", persistence);
    const items = await profileInbox.list(books.businessId, books.ownerId);
    expect(items.filter((item) => item.kind === "deadline" && item.why.includes("ago"))).toEqual([]);
  }, 30_000);
});
