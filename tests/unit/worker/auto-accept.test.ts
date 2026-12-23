import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { createPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { businessAutoAccepts, chosenAutoAccept, READER_AUTO_ACCEPT_KEY } from "../../../src/modules/worker/auto-accept";
import { getReaderAutoAccept, setReaderAutoAccept } from "../../../src/modules/worker/auto-accept-setting";
import { profileDepsFor } from "../../helpers/synthetic/profile";
import { syntheticBusiness } from "../../helpers/synthetic-books";

// LH-082 (AUT-4): whether readings that pass every check enter the books by themselves, as a setting of each business.
// Invented business, people and dates.
async function world() {
  const persistence = createPersistenceContext({ mode: "memory" });
  const books = await syntheticBusiness("S1", persistence);
  const deps = profileDepsFor(persistence, "2026-12-06");
  const member = async (role: "viewer" | "accountant" | "administrator") => {
    const suffix = randomUUID().slice(0, 8);
    const userId = await persistence.tenancyRepository.upsertUser({ providerUserId: `auto-${role}-${suffix}`, email: `auto-${role}-${suffix}@example.test`, displayName: `Auto ${role}`, emailVerified: true });
    await persistence.tenancyRepository.createMembership({ membershipId: randomUUID(), userId, businessId: books.businessId, role, isActive: true, status: "active" });
    return userId;
  };
  return { persistence, books, deps, member };
}

describe("reader auto-accept", () => {
  it("is on unless the business turned it off, and the latest choice on or before the day wins", () => {
    expect(chosenAutoAccept([], "2026-12-06")).toBe("on");
    const fact = (value: string, effectiveFrom: string) => ({ key: READER_AUTO_ACCEPT_KEY, value, effectiveFrom, createdAt: "2026-01-01T00:00:00.000Z" });
    const facts = [fact("on", "2026-03-01"), fact("off", "2026-06-01"), fact("on", "2027-01-01"), { ...fact("on", "2026-06-02"), key: "reader_privacy_mode" }, fact("yes", "2026-02-01")];
    expect(chosenAutoAccept(facts, "2026-02-15")).toBe("off");
    expect(chosenAutoAccept(facts, "2026-04-01")).toBe("on");
    expect(chosenAutoAccept(facts, "2026-12-06")).toBe("off");
  });

  it("counts as off when the facts are missing or cannot be read", async () => {
    expect(await businessAutoAccepts("any", null)).toBe(false);
    expect(await businessAutoAccepts("any", { listFacts: async () => { throw new Error("database down"); } })).toBe(false);
  });

  it("the owner turns it on and off; each change is audited without content and reaches the reading services", async () => {
    const { persistence, books, deps } = await world();
    expect(await getReaderAutoAccept(books.businessId, books.ownerId, deps)).toEqual({ mode: "on", canChange: true });
    expect(await businessAutoAccepts(books.businessId, persistence.profileRepository, "2026-12-06")).toBe(true);
    expect(await setReaderAutoAccept(books.businessId, "off", books.ownerId, deps)).toEqual({ mode: "off", canChange: true });
    expect(await businessAutoAccepts(books.businessId, persistence.profileRepository, "2026-12-06")).toBe(false);
    // The same choice again writes nothing new.
    await setReaderAutoAccept(books.businessId, "off", books.ownerId, deps);
    await setReaderAutoAccept(books.businessId, "on", books.ownerId, deps);
    expect(await businessAutoAccepts(books.businessId, persistence.profileRepository, "2026-12-06")).toBe(true);
    const audits = (await persistence.tenancyRepository.listAuditEvents(books.businessId)).filter((event) => event.type === "profile_changed");
    expect(audits.map((event) => [event.actorId, event.metadata])).toEqual([
      [books.ownerId, { keys: [READER_AUTO_ACCEPT_KEY], mode: "off" }],
      [books.ownerId, { keys: [READER_AUTO_ACCEPT_KEY], mode: "on" }],
    ]);
  });

  it("refuses anything but on or off", async () => {
    const { books, deps } = await world();
    for (const odd of ["yes", true, null, undefined, "ON"]) {
      await expect(setReaderAutoAccept(books.businessId, odd, books.ownerId, deps)).rejects.toMatchObject({ code: "INVALID_ANSWER" });
    }
  });

  it("only who may change the business's settings may change it; any member may see it; a stranger sees nothing", async () => {
    const { persistence, books, deps, member } = await world();
    for (const role of ["viewer", "accountant"] as const) {
      const someone = await member(role);
      expect(await getReaderAutoAccept(books.businessId, someone, deps)).toEqual({ mode: "on", canChange: false });
      await expect(setReaderAutoAccept(books.businessId, "on", someone, deps)).rejects.toMatchObject({ code: "INSUFFICIENT_CAPABILITY" });
    }
    const admin = await member("administrator");
    expect(await setReaderAutoAccept(books.businessId, "on", admin, deps)).toEqual({ mode: "on", canChange: true });
    const stranger = await persistence.tenancyRepository.upsertUser({ providerUserId: "auto-stranger", email: "auto-stranger@example.test", displayName: "Stranger", emailVerified: true });
    await expect(getReaderAutoAccept(books.businessId, stranger, deps)).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
  });
});
