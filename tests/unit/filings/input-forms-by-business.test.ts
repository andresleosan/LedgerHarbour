import { describe, expect, it } from "vitest";
import { inputFormsFor } from "../../../src/modules/filings/input-forms";

const keys = (...forms: Parameters<typeof inputFormsFor>[0]) => inputFormsFor(forms).map((form) => form.key);

describe("what the sheets ask, by kind of business", () => {
  it("asks each kind only for its own, and everyone for the common ones", () => {
    expect(keys("sole_trader")).toEqual(["class2_contributions", "trading_details", "assessment", "benefits_in_kind", "manpower_owners"]);
    expect(keys("company")).toEqual(["company_accounts", "corporate_return", "benefits_in_kind", "manpower_owners", "annual_confirmation"]);
    expect(keys("partnership")).toEqual(["partners", "benefits_in_kind", "manpower_owners"]);
  });

  it("keeps the sheets of the form it used to have, and shows everything until it is said", () => {
    expect(keys("sole_trader", "company")).toEqual(expect.arrayContaining(["class2_contributions", "company_accounts"]));
    expect(keys()).toHaveLength(9);
  });
});
