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
});
