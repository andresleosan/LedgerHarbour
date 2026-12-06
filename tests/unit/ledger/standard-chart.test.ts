import { describe, expect, it } from "vitest";

import { bankAccountKey, CONTROL, standardChart, SYSTEM } from "../../../src/modules/ledger/standard-chart";

describe("standardChart", () => {
  const keys = (legalForm: Parameters<typeof standardChart>[0]) => standardChart(legalForm).map((account) => account.key);

  it("sole trader: every control account that applies, owner's capital and drawings, no company equity", () => {
    const soleTrader = keys("sole_trader");
    const companyOnly: string[] = [CONTROL.shareCapital, CONTROL.reserves, CONTROL.directorLoan];
    for (const key of Object.values(CONTROL)) expect(soleTrader.includes(key), key).toBe(!companyOnly.includes(key));
    for (const key of Object.values(SYSTEM)) expect(soleTrader, key).toContain(key);
  });

  it("sole trader: fourteen expense lines with distinct self-employment fields 6 to 19", () => {
    const lines = standardChart("sole_trader").filter((account) => account.type === "expense" && account.parentKey === null && account.selfEmploymentField !== null);
    expect(lines).toHaveLength(14);
    expect(lines.map((account) => account.selfEmploymentField).sort((left, right) => left! - right!)).toEqual([6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
  });

  it("an account under a standard parent carries the parent's field", () => {
    const chart = standardChart("sole_trader");
    for (const account of chart.filter((entry) => entry.parentKey !== null && entry.type === "expense" && entry.selfEmploymentField !== null)) {
      expect(account.selfEmploymentField, account.key).toBe(chart.find((entry) => entry.key === account.parentKey)?.selfEmploymentField);
    }
  });

  it("company: share capital, reserves and director's loan, no owner's drawings, no self-employment fields", () => {
    const company = standardChart("company");
    expect(company.map((account) => account.key)).toEqual(expect.arrayContaining([CONTROL.shareCapital, CONTROL.reserves, CONTROL.directorLoan]));
    expect(company.map((account) => account.key)).not.toContain(CONTROL.ownerDrawings);
    expect(company.every((account) => account.selfEmploymentField === null)).toBe(true);
  });

  it("has unique keys and only parents that exist", () => {
    for (const form of ["sole_trader", "company", "partnership"] as const) {
      const chart = standardChart(form);
      expect(new Set(chart.map((account) => account.key)).size).toBe(chart.length);
      for (const account of chart) if (account.parentKey) expect(chart.map((entry) => entry.key)).toContain(account.parentKey);
    }
  });

  it("names the bank account of a money account", () => {
    expect(bankAccountKey("abc")).toBe("bank:abc");
  });
});
