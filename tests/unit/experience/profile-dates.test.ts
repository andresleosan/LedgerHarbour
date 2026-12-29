import { describe, expect, it } from "vitest";

import { datedAnswers, gstDetailsFrom, plannedFact, proposedDate, sensibleDate, shownFact, type DatedFact } from "../../../src/modules/experience/ui/profile-dates";
import { answersAt, type AnswerFact } from "../../../src/modules/profile/answers";
import { decideProfile } from "../../../src/modules/profile/decision";
import { generateObligations } from "../../../src/modules/profile/obligations";

const TODAY = "2026-12-29";
const fact = (key: string, value: string, effectiveFrom = "2026-01-01"): DatedFact => ({ key, value, effectiveFrom });
const trader = [fact("legal_form", "sole_trader")];
const gst = (scheme: string, frequency: string, since = "2026-01-01") => [...trader, fact("gst_registered", "true", since), fact("gst_scheme", scheme, since), fact("gst_frequency", frequency, since)];

/** What PUT /profile keeps: one value per key and date. */
const saved = (facts: DatedFact[], sent: DatedFact[]) => [...new Map([...facts, ...sent].map((item) => [`${item.key}@${item.effectiveFrom}`, item])).values()];
/** What the page sends when the owner answers, with the date it proposes or the one the owner gives. */
const answer = (facts: DatedFact[], key: string, value: string, today = TODAY, since = proposedDate(key, value, facts, today, "2026-01-01")) => saved(facts, datedAnswers(key, value, since, facts, today));
/** The periods of a return that the real generator makes from those answers. */
async function periods(facts: DatedFact[], kind: string, range = { from: "2026-01-01", to: "2027-06-30" }) {
  const known = facts as AnswerFact[];
  const yearEnd = { month: 12, day: 31 };
  const specs = await generateObligations(range, { answersAt: (day) => answersAt(known, day), profileAt: async (day) => (await decideProfile(answersAt(known, day), day, yearEnd)).profile, yearEnd });
  return specs.filter((spec) => spec.kind === kind).map((spec) => spec.periodKey);
}

describe("the date of an answer decides which returns exist", () => {
  it("asks since when for GST and staff, and then lists the periods already over", async () => {
    expect(proposedDate("gst_registered", "true", trader, TODAY, "")).toBe("");
    for (const today of [TODAY, "2027-01-05"]) {
      expect(await periods(answer(trader, "gst_registered", "true", today, "2026-07-01"), "gst_return")).toEqual(expect.arrayContaining(["2026-Q3", "2026-Q4"]));
      expect(await periods(answer(trader, "employer", "true", today, "2026-09-01"), "employer_return")).toEqual(expect.arrayContaining(["2026-09", "2026-10", "2026-11"]));
    }
  });

  it("lets a corrected «No» go: it does not win over the date given afterwards", async () => {
    const no = saved(trader, [fact("gst_registered", "false", TODAY)]);
    expect(await periods(answer(no, "gst_registered", "true", TODAY, "2026-07-01"), "gst_return")).toEqual(expect.arrayContaining(["2026-Q3", "2026-Q4"]));
  });

  it("moves a registration earlier or later without leaving a period of the old date", async () => {
    const since = gst("invoice", "quarterly", "2026-07-01");
    const earlier = answer(since, "gst_registered", "true", TODAY, "2026-04-01");
    expect(await periods(saved(earlier, gstDetailsFrom("2026-04-01", since)), "gst_return")).toEqual(expect.arrayContaining(["2026-Q2", "2026-Q3", "2026-Q4"]));
    const later = await periods(answer(since, "gst_registered", "true", TODAY, "2026-10-01"), "gst_return");
    expect(later).toContain("2026-Q4");
    expect(later).not.toContain("2026-Q3");
  });

  it("changes how often GST is sent at the start of a period, so no month falls between two returns", async () => {
    const quarterly = gst("invoice", "quarterly");
    expect(proposedDate("gst_frequency", "monthly", quarterly, TODAY, "2026-01-01")).toBe("2027-01-01");
    const list = await periods(answer(quarterly, "gst_frequency", "monthly"), "gst_return");
    expect(list).toEqual(expect.arrayContaining(["2026-Q3", "2026-Q4", "2027-01"]));
    expect(list).not.toContain("2026-12");
    // Annual accounting starts with the year: the quarters already due stay.
    expect(proposedDate("gst_scheme", "annual", quarterly, "2026-08-15", "2026-01-01")).toBe("2027-01-01");
    expect(await periods(answer(quarterly, "gst_scheme", "annual", "2026-08-15"), "gst_return")).toEqual(expect.arrayContaining(["2026-Q1", "2026-Q2"]));
  });

  it("a case the app does not cover counts from today, and what was due before stays listed", async () => {
    const before = gst("invoice", "quarterly");
    expect(proposedDate("gst_partial_exemption", "true", before, TODAY, "2026-01-01")).toBe(TODAY);
    expect(await periods(answer(before, "gst_partial_exemption", "true"), "gst_return")).toEqual(expect.arrayContaining(["2026-Q1", "2026-Q2", "2026-Q3"]));
  });

  it("leaves alone an answer saved for a day still to come", () => {
    const planned = fact("employer", "false", "2027-03-01");
    const facts = [...trader, fact("employer", "true", "2026-06-01"), planned];
    expect(plannedFact(facts, "employer", TODAY)).toEqual(planned);
    expect(shownFact(facts, "employer", TODAY)).toMatchObject({ value: "true" });
    expect(datedAnswers("employer", "true", "2026-04-01", facts, TODAY).some((item) => item.effectiveFrom === "2027-03-01")).toBe(false);
  });

  it("takes only a real date, from 2000 to a year ahead", () => {
    expect(["2026-07-01", "2027-12-29", "2000-01-01"].map((day) => sensibleDate(day, TODAY))).toEqual([true, true, true]);
    expect(["", "1999-12-31", "2028-02-01", "01/07/2026"].map((day) => sensibleDate(day, TODAY))).toEqual([false, false, false, false]);
  });
});
