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
    // Never cut: three figures after the point are asked about.
    ["12.345", "12.345", false],
    ["1.2.3", "1.23", false],
    ["abc4", "4", false],
    // As a bank writes money out.
    ["£-12.50", "12.50", true],
    ["12.50-", "12.50", true],
    ["(1,234.50)", "1234.50", true],
    ["(£12.50)", "12.50", true],
    ["GBP −12.50", "12.50", true],
    // The same mark for thousands and decimals.
    ["1,234,50", "1234.50", false],
    ["1.234.50", "1234.50", false],
    ["1.234.567,89", "1234567.89", false],
    ["1'234.50", "1234.50", false],
    ["0,125", "0.125", false],
  ])("%s becomes %s (minus seen: %s)", (raw, magnitude, sawMinus) => {
    expect(cleanMagnitude(raw)).toEqual({ magnitude, sawMinus });
  });
});

describe("cleanMagnitude for someone who writes in Spanish", () => {
  it.each([
    ["1.234", "1234"], ["12.345", "12345"], ["1.234.567", "1234567"], ["1.234,5", "1234.5"],
    // The box shows "1234.50" and "0.50" with a point: a digit too many after it never makes thousands of them. It is asked about.
    ["1234.505", "1234.505"], ["0.505", "0.505"],
  ])("%s becomes %s", (raw, magnitude) => {
    expect(cleanMagnitude(raw, { dotThousands: true }).magnitude).toBe(magnitude);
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
