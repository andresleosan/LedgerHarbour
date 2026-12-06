import { describe, expect, it } from "vitest";

import { decideProfile } from "../../../src/modules/profile/decision";
import { answersAt } from "../../../src/modules/profile/answers";
import { defaultProfile } from "../../../src/modules/profile/contract";

const yearEnd = { month: 12, day: 31 };
const decide = (facts: Array<[string, string, string]>, date: string) => decideProfile(answersAt(facts.map(([key, value, effectiveFrom]) => ({ key, value, effectiveFrom })), date), date, yearEnd);

describe("the profile decision (PRO-2)", () => {
  it("reads no answers as the default S1 profile", async () => {
    expect((await decide([], "2026-06-01")).profile).toEqual(defaultProfile());
  });

  it("gives S1 for a sole trader without GST or staff, and S2 from the GST effective date", async () => {
    const facts: Array<[string, string, string]> = [["legal_form", "sole_trader", "2026-01-01"], ["gst_registered", "true", "2026-07-01"]];
    expect((await decide(facts, "2026-06-30")).profile).toMatchObject({ code: "S1", employer: false, gst: { registered: false } });
    expect((await decide(facts, "2026-07-01")).profile).toMatchObject({ code: "S2", gst: { registered: true } });
  });

  it("gives C1 and C2 for an owner-managed company, P for a partnership, and flags employers", async () => {
    expect((await decide([["legal_form", "company", "2026-01-01"]], "2026-06-01")).profile.code).toBe("C1");
    expect((await decide([["legal_form", "company", "2026-01-01"], ["gst_registered", "true", "2026-01-01"]], "2026-06-01")).profile.code).toBe("C2");
    expect((await decide([["legal_form", "partnership", "2026-01-01"]], "2026-06-01")).profile.code).toBe("P");
    expect((await decide([["employer", "true", "2026-01-01"]], "2026-06-01")).profile).toMatchObject({ code: "S1", employer: true });
  });

  it("marks a financial-services company unsupported with a reason", async () => {
    const result = await decide([["legal_form", "company", "2026-01-01"], ["company_activity", "financial_services", "2026-01-01"]], "2026-06-01");
    expect(result.profile.code).toBe("unsupported");
    expect(result.profile.unsupportedReason).toMatch(/financial services/i);
    expect(result.reasonCode).toBe("company_financial_services");
  });

  it("marks a company with retail turnover of 200000000 pence or more unsupported, and one penny less supported", async () => {
    const company: Array<[string, string, string]> = [["legal_form", "company", "2026-01-01"]];
    expect((await decide([...company, ["retail_turnover_pence", "200000000", "2026-01-01"]], "2026-06-01")).profile.code).toBe("unsupported");
    expect((await decide([...company, ["retail_turnover_pence", "199999999", "2026-01-01"]], "2026-06-01")).profile.code).toBe("C1");
  });

  it("marks a relevant economic-substance activity and a non-sterling bank account unsupported", async () => {
    const economic = await decide([["legal_form", "company", "2026-01-01"], ["economic_substance", "true", "2026-01-01"]], "2026-06-01");
    expect(economic).toMatchObject({ reasonCode: "economic_substance", profile: { code: "unsupported" } });
    const bank = await decide([["non_sterling_account", "true", "2026-01-01"]], "2026-06-01");
    expect(bank).toMatchObject({ reasonCode: "non_sterling_account", profile: { code: "unsupported" } });
  });

  it("moves a business to the new profile from its effective date and keeps the earlier one before it", async () => {
    const facts: Array<[string, string, string]> = [["legal_form", "sole_trader", "2026-01-01"], ["legal_form", "company", "2026-09-01"]];
    expect((await decide(facts, "2026-08-31")).profile.code).toBe("S1");
    expect((await decide(facts, "2026-09-01")).profile.code).toBe("C1");
  });
});
