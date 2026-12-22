import { describe, expect, it } from "vitest";

import { invalidAnswer, isAnswerKey } from "../../../src/modules/profile/answers";
import { EMPTY_DRAFT, EMPTY_NUMBERS, firstOpenStep, needsBusinessReference, setupErrors, setupRequest, setupSteps, specialCasesFor, unsupportedBy, withChanges, type SetupDraft } from "../../../src/modules/profile/setup";

const today = "2026-12-22";
const draft = (changes: Partial<SetupDraft>): SetupDraft => ({ ...EMPTY_DRAFT, ...changes });
const soleTrader = draft({ legalForm: "sole_trader", gst: "no", employer: "no", special: [] });
const company = draft({ legalForm: "company", activity: "other", yearEnd: "december", gst: "yes", gstFrom: "2019-04-01", gstScheme: "cash", gstFrequency: "quarterly", employer: "yes", employerFrom: "2025-06-01", special: [] });
const saved = (value: SetupDraft, options = { today, answered: [] as string[] }) => setupRequest(value, EMPTY_NUMBERS, options);
const answer = (request: ReturnType<typeof saved>, key: string) => request.answers.find((item) => item.key === key);

describe("the steps of the business setup", () => {
  it("asks a sole trader without GST or staff five things, and a company with both every one", () => {
    expect(setupSteps(soleTrader)).toEqual(["legalForm", "gst", "employer", "special", "numbers"]);
    expect(setupSteps(company)).toEqual(["legalForm", "activity", "yearEnd", "gst", "gstLetter", "gstScheme", "gstFrequency", "employer", "employerFrom", "special", "numbers"]);
  });

  it("does not ask how often a business on annual accounting sends its GST return", () => {
    expect(setupSteps({ ...company, gstScheme: "annual" })).not.toContain("gstFrequency");
  });

  it("asks only a company about company cases, and only a GST business about exempt sales", () => {
    expect(specialCasesFor(soleTrader)).toEqual(["non_sterling_account", "outside_jersey", "stock_costing_other"]);
    expect(specialCasesFor(company)).toHaveLength(9);
  });

  it("asks for the business reference only of a business that sends the manpower return", () => {
    expect(needsBusinessReference(soleTrader)).toBe(true);
    expect(needsBusinessReference(company)).toBe(false);
    expect(needsBusinessReference(draft({ legalForm: "partnership", employer: "no" }))).toBe(false);
  });

  it("stops at the first question without an answer, and at none when all are answered", () => {
    expect(firstOpenStep(EMPTY_DRAFT, today)).toBe("legalForm");
    expect(firstOpenStep({ ...soleTrader, gst: "yes" }, today)).toBe("gstLetter");
    expect(firstOpenStep({ ...soleTrader, special: null }, today)).toBe("special");
    expect(firstOpenStep(soleTrader, today)).toBeNull();
    expect(firstOpenStep(company, today)).toBeNull();
  });

  it("asks about the special cases again when the business type or GST adds or removes some", () => {
    expect(withChanges(soleTrader, { legalForm: "company" }).special).toBeNull();
    expect(withChanges({ ...company, special: ["group_structure"] }, { legalForm: "sole_trader" }).special).toBeNull();
    expect(withChanges(company, { gst: "no" }).special).toBeNull();
    expect(withChanges(company, { employer: "no" }).special).toEqual([]);
  });

  it("says why the app cannot prepare the returns, from the activity or a special case", () => {
    expect(unsupportedBy(company)).toBeNull();
    expect(unsupportedBy({ ...company, activity: "utilities" })).toBe("company_utilities_or_property");
    expect(unsupportedBy({ ...soleTrader, activity: "utilities" })).toBeNull();
    expect(unsupportedBy({ ...soleTrader, special: ["outside_jersey"] })).toBe("outside_jersey");
  });

  it("refuses a day that does not exist, is half typed or is more than a year ahead", () => {
    for (const gstFrom of ["", "2026-02-30", "0202-01-01", "2062-01-01"]) expect(setupErrors("gstLetter", draft({ gst: "yes", gstFrom }), today)).toEqual({ gstFrom: "date" });
    expect(setupErrors("gstLetter", draft({ gst: "yes", gstFrom: "2027-01-01" }), today)).toEqual({});
  });
});

describe("the request that saves the setup", () => {
  it("sends only keys and values the server accepts, for every path", () => {
    for (const value of [soleTrader, company, { ...company, activity: "retail" as const, gstScheme: "annual" as const }, draft({ legalForm: "partnership", gst: "no", employer: "no", special: ["outside_jersey"] })]) {
      for (const item of saved(value).answers) {
        expect(isAnswerKey(item.key), item.key).toBe(true);
        if (isAnswerKey(item.key)) expect(invalidAnswer(item.key, item.value), `${item.key}=${item.value}`).toBeNull();
      }
    }
  });

  it("dates a first answer from the first rules, so a return of a period that has just ended is not lost", () => {
    expect(answer(saved(soleTrader), "legal_form")).toEqual({ key: "legal_form", value: "sole_trader", effectiveFrom: "2026-01-01" });
    expect(answer(saved(company), "employer")).toMatchObject({ value: "true", effectiveFrom: "2025-06-01" });
  });

  it("keeps the real GST date but never dates the scheme before the first rules, where its limit cannot be read", () => {
    const request = saved(company);
    expect(answer(request, "gst_registered")).toMatchObject({ value: "true", effectiveFrom: "2019-04-01" });
    expect(answer(request, "gst_scheme")).toMatchObject({ value: "cash", effectiveFrom: "2026-01-01" });
    expect(answer(saved({ ...company, gstFrom: "2026-07-01" }), "gst_scheme")).toMatchObject({ effectiveFrom: "2026-07-01" });
  });

  it("changes an answer that was already there from today", () => {
    expect(answer(saved(company, { today, answered: ["employer"] }), "employer")).toMatchObject({ effectiveFrom: today });
  });

  it("puts the legal form last: it marks the business as set up", () => {
    expect(saved(company).answers.at(-1)?.key).toBe("legal_form");
  });

  it("saves a company's year end and tax residence, and leaves both out for a sole trader", () => {
    expect(saved(company).yearEnd).toEqual({ month: 12, day: 31 });
    expect(saved({ ...company, yearEnd: "other", yearEndMonth: "3", yearEndDay: "31" }).yearEnd).toEqual({ month: 3, day: 31 });
    expect(answer(saved({ ...company, special: ["not_jersey_resident"] }), "jersey_resident")?.value).toBe("false");
    expect(saved(soleTrader).yearEnd).toBeUndefined();
    expect(answer(saved(soleTrader), "jersey_resident")).toBeUndefined();
  });

  it("drops answers of a path the owner has left", () => {
    const back = { ...company, legalForm: "sole_trader" as const, gst: "no" as const, employer: "no" as const, special: ["group_structure" as const] };
    const keys = saved(back).answers.map((item) => item.key);
    expect(keys).toEqual(["gst_registered", "employer", "non_sterling_account", "outside_jersey", "stock_costing_other", "legal_form"]);
  });

  it("sends the numbers trimmed, and only those that apply", () => {
    const numbers = { gstNumber: " 1234567 ", tin: "1234567890", employerReference: "  " };
    expect(setupRequest(company, numbers, { today, answered: [] }).identifiers).toEqual({ tin: "1234567890", gstNumber: "1234567" });
    expect(setupRequest(soleTrader, { ...numbers, employerReference: "B-10" }, { today, answered: [] }).identifiers).toEqual({ tin: "1234567890", employerReference: "B-10" });
  });
});
