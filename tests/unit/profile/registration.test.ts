import { afterEach, describe, expect, it, vi } from "vitest";

import { messages } from "../../../src/i18n/config";
import { getPersistenceContext, resetPersistenceContextForTests } from "../../../src/modules/persistence/repository-factory";
import { leadDaysFrom } from "../../../src/modules/profile/reminders";
import { profileInbox, registration } from "../../../src/modules/profile/registration";
import { composeRegistrations } from "../../../src/modules/registry/index";
import { shellNavForBusinesses } from "../../../src/modules/registry/shell-nav";
import { createProfileReader } from "../../../src/modules/profile/reader";
import { profileDepsFor, writeSyntheticProfile } from "../../helpers/synthetic/profile";
import { syntheticBusiness } from "../../helpers/synthetic-books";

afterEach(() => {
  vi.useRealTimers();
});

describe("profile registration", () => {
  it("registers the calendar and profile navigation items with labels in both languages", async () => {
    expect(registration.navItems.map((item) => item.key)).toEqual(["calendar", "profile"]);
    const persistence = getPersistenceContext();
    const books = await syntheticBusiness("S1", persistence);
    const nav = await shellNavForBusinesses([books.businessId], createProfileReader(persistence.profileRepository), "2026-06-01", composeRegistrations([registration]));
    const items = nav[books.businessId];
    expect(items.map((item) => item.href)).toEqual(["/calendar", "/profile"]);
    expect(items[0].label).toEqual({ en: messages.en.profile.nav.calendar, es: messages.es.profile.nav.calendar });
    expect(items.filter((item) => item.mobile).map((item) => item.key)).toEqual(["calendar"]);
  });

  it("puts deadlines and threshold warnings in the inbox, and nothing for a non-member", async () => {
    await resetPersistenceContextForTests();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-10T09:00:00Z") });
    const persistence = getPersistenceContext();
    const books = await syntheticBusiness("S1", persistence);
    await writeSyntheticProfile("S1", persistence, books, profileDepsFor(persistence, "2027-07-10"));
    const items = await profileInbox.list(books.businessId, books.ownerId);
    const personal = items.find((item) => item.id === "deadline:personal_return:2026");
    expect(personal).toMatchObject({ kind: "deadline", dueDate: "2027-07-31", urgency: 1, href: `/business/${books.businessId}/calendar` });
    expect(personal?.title).toContain("Personal tax return");
    expect(items.find((item) => item.id === "deadline:class2_contribution:2027-07")?.dueDate).toBe("2027-07-15");
    expect(items.find((item) => item.id === "deadline:class2_contribution:2027-07")?.urgency).toBe(3);
    const outsider = (await syntheticBusiness("S1", persistence)).ownerId;
    expect(await profileInbox.list(books.businessId, outsider)).toEqual([]);
  });
});

describe("reminder lead times", () => {
  it("uses the defaults for no answer, and sorts the owner's list from the widest", () => {
    expect(leadDaysFrom(undefined)).toEqual([30, 7]);
    expect(leadDaysFrom("")).toEqual([30, 7]);
    expect(leadDaysFrom("3, 14,14,60")).toEqual([60, 14, 3]);
    expect(leadDaysFrom("999,x")).toEqual([30, 7]);
  });
});
