import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createTestDatabase } from "../../../src/db/test-database";
import { createPersistenceContext, getPersistenceContext, resetPersistenceContextForTests, type PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { profileInbox } from "../../../src/modules/profile/registration";
import { getSetupState, listObligationPeriods, saveProfileAnswers } from "../../../src/modules/profile/service";
import { EMPTY_DRAFT, EMPTY_NUMBERS, setupRequest, type SetupDraft } from "../../../src/modules/profile/setup";
import { profileDepsFor } from "../../helpers/synthetic/profile";
import { syntheticBusiness } from "../../helpers/synthetic-books";

const soleTrader: SetupDraft = { ...EMPTY_DRAFT, legalForm: "sole_trader", gst: "no", employer: "no", special: [] };
const company: SetupDraft = { ...EMPTY_DRAFT, legalForm: "company", activity: "other", yearEnd: "december", gst: "yes", gstFrom: "2019-04-01", gstScheme: "cash", gstFrequency: "quarterly", employer: "yes", employerFrom: "2025-06-01", special: [] };

describe.each(["memory", "postgres"] as const)("the business setup, saved and read back (%s mode)", (mode) => {
  let persistence: PersistenceContext;
  let close = async () => {};
  beforeAll(async () => {
    if (mode === "memory") { persistence = createPersistenceContext({ mode: "memory" }); return; }
    const database = await createTestDatabase();
    persistence = createPersistenceContext({ mode: "postgres", database: database.db });
    close = () => database.close();
  }, 60_000);
  afterAll(async () => { await close(); });

  /** Answers the setup on `today` and lists what falls due from that day on. */
  async function setUp(draft: SetupDraft, today: string) {
    const books = await syntheticBusiness("S1", persistence);
    const deps = profileDepsFor(persistence, today);
    expect(await getSetupState(books.businessId, books.ownerId, deps)).toEqual({ done: false, answered: [], legalForms: [], dates: "known" });
    await saveProfileAnswers(books.businessId, setupRequest(draft, EMPTY_NUMBERS, { today, answered: [] }), books.ownerId, deps);
    expect((await getSetupState(books.businessId, books.ownerId, deps)).done).toBe(true);
    return listObligationPeriods(books.businessId, { from: today, to: "2027-12-31" }, deps);
  }
  const kinds = (periods: Awaited<ReturnType<typeof setUp>>) => [...new Set(periods.map((period) => period.kind))].sort();

  it("gives a company its own deadlines and none of a sole trader's", async () => {
    expect(kinds(await setUp(company, "2026-12-22"))).toEqual(["accounts_approval", "annual_confirmation", "benefits_in_kind", "corporate_return", "employer_return", "gst_return"]);
    expect(kinds(await setUp(soleTrader, "2026-12-22"))).toEqual(["class2_contribution", "manpower_return", "personal_return", "personal_tax_payment"]);
  }, 60_000);

  it("keeps the returns of a period that ended just before the owner answered", async () => {
    const periods = await setUp(company, "2027-01-10");
    expect(periods.find((period) => period.kind === "gst_return" && period.periodKey === "2026-Q4")?.dueDate).toBe("2027-01-31");
    expect(periods.find((period) => period.kind === "employer_return" && period.periodKey === "2026-12")?.dueDate).toBe("2027-01-15");
  }, 60_000);

  it("says when the app does not know the dates, instead of an empty calendar", async () => {
    const stateOf = async (draft: SetupDraft) => {
      const books = await syntheticBusiness("S1", persistence);
      const deps = profileDepsFor(persistence, "2026-12-22");
      await saveProfileAnswers(books.businessId, setupRequest(draft, EMPTY_NUMBERS, { today: "2026-12-22", answered: [] }), books.ownerId, deps);
      return (await getSetupState(books.businessId, books.ownerId, deps)).dates;
    };
    expect(await stateOf({ ...soleTrader, legalForm: "partnership" })).toBe("partnership");
    expect(await stateOf({ ...company, activity: "financial_services" })).toBe("unsupported");
    expect(await stateOf({ ...soleTrader, special: ["outside_jersey"] })).toBe("unsupported");
    expect(await stateOf(company)).toBe("known");
  }, 60_000);

  it("is closed to someone from another business", async () => {
    const books = await syntheticBusiness("S1", persistence);
    const outsider = (await syntheticBusiness("S1", persistence)).ownerId;
    await expect(getSetupState(books.businessId, outsider, profileDepsFor(persistence))).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
  }, 60_000);
});

describe("the inbox before and after the setup", () => {
  it("asks for the setup instead of guessing deadlines, then lists the real ones", async () => {
    delete process.env.PERSISTENCE_MODE;
    await resetPersistenceContextForTests();
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-07-10T09:00:00Z") });
    try {
      const books = await syntheticBusiness("S1", getPersistenceContext());
      const before = await profileInbox.list(books.businessId, books.ownerId);
      expect(before).toHaveLength(1);
      expect(before[0]).toMatchObject({ kind: "setup", urgency: 3, href: `/business/${books.businessId}/setup` });

      await saveProfileAnswers(books.businessId, setupRequest(soleTrader, EMPTY_NUMBERS, { today: "2027-07-10", answered: [] }), books.ownerId);
      const after = await profileInbox.list(books.businessId, books.ownerId);
      expect(after.some((item) => item.kind === "setup")).toBe(false);
      expect(after.some((item) => item.id === "deadline:personal_return:2026")).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  }, 60_000);
});
