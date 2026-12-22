import { describe, expect, it } from "vitest";

import { businessPrivateNames, looksLikePerson, nameFromEmail, readerScope } from "../../../src/modules/worker/private-names";
import type { BusinessId, UserId } from "../../../src/modules/tenancy/types";

// LH-082 security review (A1.8, M2): the app's second net for the reader's masking. Every name is invented.
describe("reader private names and scope", () => {
  it("the scope is a stable, opaque hash that the contract accepts", () => {
    expect(readerScope("business-1")).toBe(readerScope("business-1"));
    expect(readerScope("business-1")).not.toBe(readerScope("business-2"));
    expect(readerScope("business-1")).toMatch(/^[a-f0-9]{32}$/);
    expect(readerScope("business-1")).not.toContain("business");
  });

  it("tells people from companies and reads names out of e-mails", () => {
    expect(looksLikePerson("Odile Penhallow")).toBe(true);
    expect(looksLikePerson("Harbourlight Teas Ltd")).toBe(false);
    expect(looksLikePerson("Talleres Ficticios S.L.")).toBe(false);
    for (const shop of ["Netflix", "Jersey Electricity", "Penhallow Plumbing", "Sainsbury's", "booking.com", "M&S", "Seguros Marejada", "Penhallow & Co", "Marejada S.A.", "42"]) expect(looksLikePerson(shop), shop).toBe(false);
    // Anything that could be somebody is somebody, a given name on its own included.
    for (const person of [
      "O. Penhallow", "O.Penhallow", "S.A. Penhallow", "Penhallow, Odile", "Odile Mary Penhallow", "María", "Dr Penhallow", "Odile O'Tull",
      "Odile Penhallow Plumbing", "O Penhallow Plumbing", "Maria Cleaning", "Odile Baker", "Odile Penhallow-Tull", "Penhallow & Tull", "Quiet Lantern", "山田太郎",
    ]) expect(looksLikePerson(person), person).toBe(true);
    expect(nameFromEmail("odile.penhallow+bank@example.test")).toBe("odile penhallow");
    expect(nameFromEmail("info@example.test")).toBeNull();
    expect(nameFromEmail("op1@example.test")).toBeNull();
  });

  it("gathers the business, its active members and its person contacts, at most 50, skipping a source that fails", async () => {
    const contacts = [
      { name: "Odile Penhallow", isActive: true, mergedIntoId: null },
      { name: "Harbourlight Teas Ltd", isActive: true, mergedIntoId: null },
      { name: "Old Spelling", isActive: true, mergedIntoId: "c-2" },
      { name: "Gone Person", isActive: false, mergedIntoId: null },
      ...Array.from({ length: 60 }, (_, i) => ({ name: `Invented Person ${String.fromCharCode(65 + (i % 26))}${i}`, isActive: true, mergedIntoId: null })),
    ];
    const names = await businessPrivateNames("business-1", {
      findBusiness: async (id: BusinessId) => (id === "business-1" ? { name: "Quayside Kitchen" } : null),
      listMemberships: async () => [
        { userId: "u1" as UserId, isActive: true },
        { userId: "u2" as UserId, isActive: false },
      ],
      findUserById: async (id: UserId) => ({ email: id === "u1" ? "brannoc.tull@example.test" : "left.member@example.test" }),
      listContacts: async () => contacts,
    });
    expect(names.slice(0, 3)).toEqual(["Quayside Kitchen", "brannoc tull", "Odile Penhallow"]);
    expect(names).toHaveLength(50);
    expect(names).not.toContain("Harbourlight Teas Ltd");
    expect(names).not.toContain("Old Spelling");
    expect(names).not.toContain("Gone Person");
    expect(names).not.toContain("left member");

    const partial = await businessPrivateNames("business-1", {
      findBusiness: async () => {
        throw new Error("down");
      },
      listMemberships: async () => [],
      listContacts: async () => [{ name: "Odile Penhallow", isActive: true, mergedIntoId: null }],
    });
    expect(partial).toEqual(["Odile Penhallow"]);
  });

  it("takes a member's own name too, but not one that only repeats the e-mail", async () => {
    const users: Record<string, { email: string; displayName?: string }> = {
      u1: { email: "info@example.test", displayName: "Brannoc Tull" },
      u2: { email: "orders@example.test", displayName: "Orders" },
      u3: { email: "maria@example.test", displayName: "maria" },
      u4: { email: "odile.penhallow@example.test", displayName: "Odile Penhallow" },
    };
    expect(await businessPrivateNames("business-1", {
      findBusiness: async () => null,
      listMemberships: async () => Object.keys(users).map((userId) => ({ userId: userId as UserId, isActive: true })),
      findUserById: async (id: UserId) => users[id],
      listContacts: async () => [],
    })).toEqual(["Brannoc Tull", "maria", "Odile Penhallow"]);
  });

  it("a line keeps 50 names with the surest people first, and strict keeps them all", async () => {
    const letters = "abcdefghijklmnopqrstuvwxyz";
    const doubtful = Array.from({ length: 60 }, (_, i) => `Quiet Lantern${letters[i % 26]}${letters[Math.floor(i / 26)]}`);
    const sources = {
      findBusiness: async () => ({ name: "Quayside Kitchen" }),
      listMemberships: async () => [],
      listContacts: async () => [...doubtful, "Maria Penhallow"].map((name) => ({ name, isActive: true, mergedIntoId: null })),
    };
    const line = await businessPrivateNames("business-1", sources);
    expect(line).toHaveLength(50);
    expect(line.slice(0, 2)).toEqual(["Quayside Kitchen", "Maria Penhallow"]);
    expect(await businessPrivateNames("business-1", sources, { strict: true })).toHaveLength(62);
  });

  it("when strict, any source that fails is an error, so nobody works with a name missing", async () => {
    const down = async () => { throw new Error("down"); };
    const sources = {
      findBusiness: async () => ({ name: "Quayside Kitchen" }),
      listMemberships: async () => [{ userId: "u1" as UserId, isActive: true }],
      findUserById: async () => ({ email: "brannoc.tull@example.test" }),
      listContacts: async () => [],
    };
    expect(await businessPrivateNames("business-1", sources, { strict: true })).toEqual(["Quayside Kitchen", "brannoc tull"]);
    for (const failing of Object.keys(sources)) await expect(businessPrivateNames("business-1", { ...sources, [failing]: down }, { strict: true }), failing).rejects.toThrow("down");
  });
});
