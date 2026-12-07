import { describe, expect, it } from "vitest";

import { parsePounds } from "@/modules/accounting/money";
import { cleanMagnitude, joinAmount, splitAmount } from "@/ui/primitives/amount-text";

describe("cleanMagnitude", () => {
  it.each([
    ["-12.50", "12.50", true],
    ["−3", "3", true],
    ["12,5", "12.5", false],
    ["45,50", "45.50", false],
    ["1,250", "1250", false],
    ["£1,234.50", "1234.50", false],
    ["1 234.5", "1234.5", false],
    ["250", "250", false],
    ["", "", false],
    ["12.345", "12.34", false],
    ["1.2.3", "1.23", false],
    ["abc4", "4", false],
  ])("%s becomes %s (minus seen: %s)", (raw, magnitude, sawMinus) => {
    expect(cleanMagnitude(raw)).toEqual({ magnitude, sawMinus });
  });
});

describe("joinAmount and splitAmount", () => {
  it("joins the sign and the magnitude in the form parsePounds reads", () => {
    expect(joinAmount(true, "250.00")).toBe("-250.00");
    expect(joinAmount(false, "250.00")).toBe("250.00");
    expect(joinAmount(true, "0")).toBe("0");
    expect(joinAmount(true, "0.00")).toBe("0.00");
    expect(joinAmount(true, "")).toBe("");
  });

  it("never gives parsePounds text it rejects, for a valid magnitude", () => {
    for (const negative of [true, false]) for (const magnitude of ["0", "7", "12.5", "250.00", "1234567.89"]) {
      expect(() => parsePounds(joinAmount(negative, magnitude))).not.toThrow();
    }
  });

  it("splits what it joined", () => {
    expect(splitAmount("-250.00")).toEqual({ negative: true, magnitude: "250.00" });
    expect(splitAmount("12.50")).toEqual({ negative: false, magnitude: "12.50" });
    expect(splitAmount("")).toEqual({ negative: false, magnitude: "" });
  });
});
