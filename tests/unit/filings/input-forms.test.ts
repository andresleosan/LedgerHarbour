import { describe, expect, it } from "vitest";

import { FILING_INPUT_KEYS } from "../../../src/modules/filings/inputs";
import { formToValue, FormValueError, INPUT_FORMS, valueToForm } from "../../../src/modules/filings/input-forms";

const form = (key: string) => INPUT_FORMS.find((candidate) => candidate.key === key)!;

describe("owner input forms", () => {
  it("has a form for every input key a pack reads", () => {
    expect(INPUT_FORMS.map((candidate) => candidate.key).sort()).toEqual([...FILING_INPUT_KEYS].sort());
  });

  it("keeps money in pence and shares in hundredths of a percent, and reads them back", () => {
    expect(formToValue(form("class2_contributions"), { standardPence: "9000.50", additionalPence: "" })).toEqual({ standardPence: 900_050 });
    const partners = formToValue(form("partners"), { partners: [{ name: "A", shareBasisPoints: "33.33" }, { name: "", shareBasisPoints: "" }] });
    expect(partners).toEqual({ partners: [{ name: "A", shareBasisPoints: 3_333 }] });
    expect(valueToForm(form("partners"), partners)).toEqual({ partners: [{ name: "A", shareBasisPoints: "33.33" }] });
  });

  it("saves a list as a list, lines as an array, and names the field it cannot read", () => {
    expect(formToValue(form("benefits_in_kind"), { items: [{ employeeId: "e1", kind: "company_car", description: "", valuePence: "1200" }] })).toEqual([{ employeeId: "e1", kind: "company_car", valuePence: 120_000 }]);
    expect(formToValue(form("annual_confirmation"), { registeredOffice: "1 Quay", directors: "A\n\nB ", secretary: "S", beneficialOwners: "", members: "M", lastReviewedOn: "2026-12-01" })).toMatchObject({ directors: ["A", "B"], beneficialOwners: [] });
    expect(() => formToValue(form("assessment"), { firstPaymentPence: "abc" })).toThrow(FormValueError);
    expect(() => formToValue(form("company_accounts"), { approvalDate: "yesterday" })).toThrow(FormValueError);
  });
});
