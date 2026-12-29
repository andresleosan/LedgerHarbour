import { describe, expect, it } from "vitest";

import { suggestAccount } from "../../../src/app/(app)/business/[businessId]/settings/chart/suggest";
import { standardChart } from "../../../src/modules/ledger/standard-chart";
import { SYNTHETIC_HEADINGS } from "../../fixtures/workbook/synthetic-template";

const accounts = standardChart("sole_trader").map(({ key, name, type }) => ({ key, name, type, isActive: true }));
const suggest = (displayName: string, group: Parameters<typeof suggestAccount>[0]["group"], offered = accounts) => suggestAccount({ displayName, group }, offered);

describe("the line suggested for a category of the workbook", () => {
  it("proposes nine of the twelve of the sample workbook and leaves the doubtful ones to the owner", () => {
    const named = SYNTHETIC_HEADINGS.flatMap(({ value, group }) => (typeof value === "string" && !value.includes("do not use") ? [[value.trim(), suggest(value, group)]] : []));
    expect(Object.fromEntries(named)).toEqual({
      "Sales": "income.sales", "Sundry income": "income.other", "Stock bought": "cos.purchases", "Freight in": null, "Premises": "expense.premises", "Staff costs": "expense.wages",
      "Phone": "expense.office", "Tools": null, "Loans": accounts.find(({ name }) => name === "Loans")!.key, "Tax owed": null, "Owner capital": "owner_capital", "Owner drawings": "owner_drawings",
    });
  });

  it("proposes nothing when two lines fit, the word is of another group, or the line is not in use", () => {
    expect(suggest("Phone and travel", "expenses")).toBeNull();
    expect(suggest("Sales returns", "income")).toBeNull();
    expect(suggest("Rent", "income")).toBeNull();
    expect(suggest("Rent", "expenses", accounts.map((account) => ({ ...account, isActive: false })))).toBeNull();
    // A whole word, not a piece of one.
    expect(suggest("Current things", "expenses")).toBeNull();
  });

  it("reads Spanish, accents and signs, and never proposes a bank account", () => {
    expect(suggest("TELÉFONO / móvil", "expenses")).toBe("expense.office");
    expect(suggest("Main bank", "assets", [{ key: "bank:1", name: "Main bank", type: "asset", isActive: true }])).toBeNull();
  });
});
