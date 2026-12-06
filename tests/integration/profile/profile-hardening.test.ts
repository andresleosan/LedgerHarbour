import { randomUUID } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import { createPersistenceContext, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { ProfileError } from "../../../src/modules/profile/errors";
import { setGstSchemeValidator } from "../../../src/modules/profile/gst-scheme";
import { listObligationPeriods, readIdentifiers, saveProfileAnswers, setObligationStatus } from "../../../src/modules/profile/service";
import type { MembershipRole } from "../../../src/modules/permissions/roles";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";
import { profileDepsFor, writeSyntheticProfile } from "../../helpers/synthetic/profile";
import { syntheticBusiness } from "../../helpers/synthetic-books";

async function addMember(persistence: PersistenceContext, businessId: BusinessId, role: MembershipRole): Promise<UserId> {
  const suffix = randomUUID().slice(0, 8);
  const userId = await persistence.tenancyRepository.upsertUser({ providerUserId: `member-${suffix}`, email: `member-${suffix}@example.test`, displayName: `Member ${suffix}`, emailVerified: true });
  await persistence.tenancyRepository.createMembership({ membershipId: randomUUID(), userId, businessId, role, isActive: true, status: "active" });
  return userId;
}

const rejects = async (promise: Promise<unknown>, code: string) => {
  const error = await promise.then(() => null, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(ProfileError);
  expect((error as ProfileError).code).toBe(code);
};

describe("profile hardening (memory mode)", () => {
  let persistence: PersistenceContext;
  beforeAll(() => {
    persistence = createPersistenceContext({ mode: "memory" });
  });
  const range = { from: "2026-01-01", to: "2027-12-31" };

  it("gives plain identifiers only to the owner level, audits that read, and masks them for everyone else", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const deps = profileDepsFor(persistence);
    await saveProfileAnswers(books.businessId, { identifiers: { tin: "JY123456C" } }, books.ownerId, deps);
    const admin = await addMember(persistence, books.businessId, "administrator");
    const accountant = await addMember(persistence, books.businessId, "accountant");
    const outsider = (await syntheticBusiness("S1", persistence)).ownerId;

    const masked = await readIdentifiers(books.businessId, admin, deps);
    expect(masked).toMatchObject({ plain: false, values: { tin: "******56C" } });
    expect((await readIdentifiers(books.businessId, accountant, deps)).plain).toBe(false);
    await rejects(readIdentifiers(books.businessId, outsider, deps), "BUSINESS_ACCESS_DENIED");
    const auditTypes = async () => (await persistence.tenancyRepository.listAuditEvents(books.businessId)).filter((event) => event.type === "identifier_read");
    expect(await auditTypes()).toHaveLength(0);

    const owner = await readIdentifiers(books.businessId, books.ownerId, deps);
    expect(owner).toMatchObject({ plain: true, values: { tin: "JY123456C" } });
    expect(await auditTypes()).toHaveLength(1);
    await readIdentifiers(books.businessId, books.ownerId, deps);
    const events = await auditTypes();
    expect(events).toHaveLength(2);
    expect(JSON.stringify(events)).not.toContain("JY123456C");
  });

  it("refuses filed and paid on a period that is not approved unless the actor holds approve_filing", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const deps = profileDepsFor(persistence);
    await writeSyntheticProfile("S1", persistence, books, deps);
    await listObligationPeriods(books.businessId, range, deps);
    const admin = await addMember(persistence, books.businessId, "administrator");
    const key = ["personal_return", "2026"] as const;

    await rejects(setObligationStatus(books.businessId, ...key, "filed", { actorId: admin }, deps), "INVALID_TRANSITION");
    await rejects(setObligationStatus(books.businessId, ...key, "paid", { actorId: admin }, deps), "INVALID_TRANSITION");
    await rejects(setObligationStatus(books.businessId, ...key, "approved", { actorId: admin }, deps), "INSUFFICIENT_CAPABILITY");
    expect((await persistence.profileRepository.findPeriod(books.businessId, ...key))?.status).toBe("not_started");

    // Earlier steps are open to the bookkeeper.
    expect((await setObligationStatus(books.businessId, ...key, "books_incomplete", { actorId: admin }, deps)).status).toBe("books_incomplete");
    expect((await setObligationStatus(books.businessId, ...key, "ready_to_review", { actorId: admin }, deps)).status).toBe("ready_to_review");

    // Once the owner approves, the bookkeeper may record the filing and the payment, but not undo the approval.
    await setObligationStatus(books.businessId, ...key, "approved", { actorId: books.ownerId }, deps);
    expect((await setObligationStatus(books.businessId, ...key, "filed", { actorId: admin, filedOn: "2027-06-01" }, deps)).status).toBe("filed");
    expect((await setObligationStatus(books.businessId, ...key, "paid", { actorId: admin, paidOn: "2027-06-02" }, deps)).status).toBe("paid");
    await rejects(setObligationStatus(books.businessId, ...key, "ready_to_review", { actorId: admin }, deps), "INVALID_TRANSITION");
    await rejects(setObligationStatus(books.businessId, ...key, "approved", { actorId: admin }, deps), "INSUFFICIENT_CAPABILITY");
    // A filing record on a paid period is not a step back.
    expect((await setObligationStatus(books.businessId, ...key, "filed", { actorId: admin, filedOn: "2027-06-03" }, deps)).status).toBe("paid");

    // The owner may step back, and may skip ahead.
    expect((await setObligationStatus(books.businessId, ...key, "ready_to_review", { actorId: books.ownerId }, deps)).status).toBe("ready_to_review");
    expect((await setObligationStatus(books.businessId, "personal_tax_payment", "2026-first", "paid", { actorId: books.ownerId, paidOn: "2026-11-20" }, deps)).status).toBe("paid");
  });

  it("rejects a range wider than three years or outside 2000 to 2100, and persists nothing for it", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const deps = profileDepsFor(persistence);
    for (const bad of [
      { from: "2026-01-01", to: "2029-01-02" },
      { from: "1999-12-31", to: "2000-06-30" },
      { from: "2100-06-01", to: "2101-01-01" },
      { from: "2027-01-01", to: "2026-01-01" },
      { from: "2026-13-01", to: "2026-12-31" },
      { from: "0000-01-01", to: "9999-12-31" },
    ]) {
      await rejects(listObligationPeriods(books.businessId, bad, deps), "INVALID_RANGE");
    }
    expect(await persistence.profileRepository.listPeriods(books.businessId, { from: "0000-01-01", to: "9999-12-31" })).toEqual([]);
    expect((await listObligationPeriods(books.businessId, { from: "2026-01-01", to: "2029-01-01" }, deps)).length).toBeGreaterThan(0);
    const stored = await persistence.profileRepository.listPeriods(books.businessId, { from: "0000-01-01", to: "9999-12-31" });
    expect(stored.every((period) => period.dueDate >= "2026-01-01" && period.dueDate <= "2029-01-01")).toBe(true);
  });
});

describe("GST scheme changes go through one function", () => {
  it("asks the validator before saving a gst_scheme answer and saves nothing when it refuses", async () => {
    const persistence = createPersistenceContext({ mode: "memory" });
    const books = await syntheticBusiness("S2", persistence);
    const deps = profileDepsFor(persistence);
    const seen: unknown[] = [];
    setGstSchemeValidator(async (change) => {
      seen.push(change);
      if (change.scheme === "annual") throw new ProfileError("GST_SCHEME_NOT_ALLOWED");
    });
    try {
      await saveProfileAnswers(books.businessId, { answers: [{ key: "gst_scheme", value: "cash", effectiveFrom: "2026-07-01" }, { key: "employer", value: "true", effectiveFrom: "2026-07-01" }] }, books.ownerId, deps);
      await rejects(saveProfileAnswers(books.businessId, { answers: [{ key: "employer", value: "false", effectiveFrom: "2026-08-01" }, { key: "gst_scheme", value: "annual", effectiveFrom: "2026-08-01" }] }, books.ownerId, deps), "GST_SCHEME_NOT_ALLOWED");
      expect(seen).toEqual([
        { businessId: books.businessId, scheme: "cash", effectiveFrom: "2026-07-01" },
        { businessId: books.businessId, scheme: "annual", effectiveFrom: "2026-08-01" },
      ]);
      const facts = await persistence.profileRepository.listFacts(books.businessId);
      expect(facts.some((fact) => fact.key === "gst_scheme" && fact.value === "annual")).toBe(false);
      expect(facts.some((fact) => fact.key === "employer" && fact.effectiveFrom === "2026-08-01")).toBe(false);
    } finally {
      setGstSchemeValidator(null);
    }
  });
});
