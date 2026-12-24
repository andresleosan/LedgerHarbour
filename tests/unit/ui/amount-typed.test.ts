import { describe, expect, it } from "vitest";

import { cleanMagnitude, typedMagnitude } from "@/ui/primitives/amount-text";

/** Types the text key by key, as the box does: what is shown is what the next key is added to. */
function typeInto(text: string, options: { dotThousands?: boolean } = {}): string {
  let shown = "";
  for (const key of text) shown = typedMagnitude(shown + key);
  return cleanMagnitude(shown, options).magnitude;
}

describe("an amount typed key by key", () => {
  it.each(["1,234.56", "£1,234.56", "1.234,56", "1234.56", "1 234,56"])("%s is 1234.56 in both languages", (text) => {
    expect(typeInto(text)).toBe("1234.56");
    expect(typeInto(text, { dotThousands: true })).toBe("1234.56");
  });

  it.each([["1,200", "1200"], ["12,5", "12.5"], ["1,234,567.80", "1234567.80"], ["1.234.567,8", "1234567.8"], ["12.345", "12.345"], ["abc", ""]])("%s is %s", (text, amount) => {
    expect(typeInto(text)).toBe(amount);
  });

  it("reads a lone point with three digits as thousands only for someone who writes in Spanish, and never cuts it for the rest", () => {
    expect(typeInto("1.234", { dotThousands: true })).toBe("1234");
    expect(typeInto("1.23", { dotThousands: true })).toBe("1.23");
    expect(typeInto("1.234")).toBe("1.234");
  });
});
