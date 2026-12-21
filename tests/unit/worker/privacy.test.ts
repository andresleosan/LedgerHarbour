import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { businessReaderPrivacy, chosenPrivacyMode, getReaderPrivacy, READER_PRIVACY_KEY, readerPrivacyMode, setReaderPrivacy } from "../../../src/modules/worker/privacy";
import { profileDepsFor } from "../../helpers/synthetic/profile";
import { syntheticBusiness } from "../../helpers/synthetic-books";

// LH-082: the reader's privacy as a setting of each business. Invented business, people and dates.
const allowed = { READER_HYBRID_ALLOWED: "true" };

async function world() {
  const persistence = createPersistenceContext({ mode: "memory" });
  const books = await syntheticBusiness("S1", persistence);
  const deps = profileDepsFor(persistence, "2026-12-06");
  const member = async (role: "viewer" | "accountant" | "administrator") => {
    const suffix = randomUUID().slice(0, 8);
    const userId = await persistence.tenancyRepository.upsertUser({ providerUserId: `reader-${role}-${suffix}`, email: `reader-${role}-${suffix}@example.test`, displayName: `Reader ${role}`, emailVerified: true });
    await persistence.tenancyRepository.createMembership({ membershipId: randomUUID(), userId, businessId: books.businessId, role, isActive: true, status: "active" });
    return userId;
  };
  return { persistence, books, deps, member };
}

describe("reader privacy", () => {
  it("is local by default, and hybrid only counts when the server allows it", () => {
    expect(chosenPrivacyMode([], "2026-12-06")).toBe("local");
    expect(readerPrivacyMode("hybrid", {})).toBe("local");
    expect(readerPrivacyMode("hybrid", { READER_HYBRID_ALLOWED: "yes" })).toBe("local");
    expect(readerPrivacyMode("hybrid", allowed)).toBe("hybrid");
    expect(readerPrivacyMode("local", allowed)).toBe("local");
  });

  it("the latest choice on or before the day wins", () => {
    const fact = (value: string, effectiveFrom: string, createdAt = "2026-01-01T00:00:00.000Z") => ({ key: READER_PRIVACY_KEY, value, effectiveFrom, createdAt });
    const facts = [fact("hybrid", "2026-03-01"), fact("local", "2026-06-01"), fact("hybrid", "2027-01-01"), { ...fact("hybrid", "2026-06-02"), key: "legal_form" }];
    expect(chosenPrivacyMode(facts, "2026-02-01")).toBe("local");
    expect(chosenPrivacyMode(facts, "2026-04-01")).toBe("hybrid");
    expect(chosenPrivacyMode(facts, "2026-12-06")).toBe("local");
  });

  it("the owner changes it; the change is audited without content and reaches the reader", async () => {
    const { persistence, books, deps } = await world();
    expect(await getReaderPrivacy(books.businessId, books.ownerId, deps, allowed)).toEqual({ mode: "local", effective: "local", hybridAllowed: true, canChange: true });
    expect(await setReaderPrivacy(books.businessId, "hybrid", books.ownerId, deps, allowed)).toMatchObject({ mode: "hybrid", effective: "hybrid" });
    expect(await businessReaderPrivacy(books.businessId, persistence.profileRepository, allowed, "2026-12-06")).toBe("hybrid");
    // The same choice again writes nothing new.
    await setReaderPrivacy(books.businessId, "hybrid", books.ownerId, deps, allowed);
    const audits = (await persistence.tenancyRepository.listAuditEvents(books.businessId)).filter((event) => event.type === "profile_changed");
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata).toEqual({ keys: [READER_PRIVACY_KEY], mode: "hybrid" });
    // Without the server's permission the business's choice stays, but the reader is told "local".
    expect(await businessReaderPrivacy(books.businessId, persistence.profileRepository, {}, "2026-12-06")).toBe("local");
    expect(await getReaderPrivacy(books.businessId, books.ownerId, deps, {})).toMatchObject({ mode: "hybrid", effective: "local", hybridAllowed: false });
    await setReaderPrivacy(books.businessId, "local", books.ownerId, deps, {});
    expect(await businessReaderPrivacy(books.businessId, persistence.profileRepository, allowed, "2026-12-06")).toBe("local");
  });

  it("hybrid is refused when the server does not allow it, and anything else always", async () => {
    const { books, deps } = await world();
    await expect(setReaderPrivacy(books.businessId, "hybrid", books.ownerId, deps, {})).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    await expect(setReaderPrivacy(books.businessId, "external", books.ownerId, deps, allowed)).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    await expect(setReaderPrivacy(books.businessId, null, books.ownerId, deps, allowed)).rejects.toMatchObject({ code: "INVALID_ANSWER" });
  });

  it("only who may change the business's settings may change it; any member may see it", async () => {
    const { books, deps, member } = await world();
    for (const role of ["viewer", "accountant"] as const) {
      const someone = await member(role);
      expect(await getReaderPrivacy(books.businessId, someone, deps, allowed)).toMatchObject({ mode: "local", canChange: false });
      await expect(setReaderPrivacy(books.businessId, "hybrid", someone, deps, allowed)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
    }
    const admin = await member("administrator");
    expect(await setReaderPrivacy(books.businessId, "hybrid", admin, deps, allowed)).toMatchObject({ mode: "hybrid", canChange: true });
  });

  it("a stranger to the business sees nothing", async () => {
    const { persistence, books, deps } = await world();
    const stranger = await persistence.tenancyRepository.upsertUser({ providerUserId: "reader-stranger", email: "reader-stranger@example.test", displayName: "Stranger", emailVerified: true });
    await expect(getReaderPrivacy(books.businessId, stranger, deps, allowed)).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
  });
});
