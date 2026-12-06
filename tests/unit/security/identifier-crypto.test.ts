import { describe, expect, it } from "vitest";

import { decryptIdentifier, encryptIdentifier, maskIdentifier } from "../../../src/modules/security/identifier-crypto";

describe("identifier crypto (SEC-3)", () => {
  it("masks all but the last three characters", () => {
    expect(maskIdentifier("JY123456C")).toBe("******56C");
    expect(maskIdentifier("AB")).toBe("**");
  });

  it("round-trips, never stores the plain text, and encrypts the same text differently each time", () => {
    const plain = "JY123456C";
    const first = encryptIdentifier(plain);
    const second = encryptIdentifier(plain);
    expect(decryptIdentifier(first)).toBe(plain);
    expect(decryptIdentifier(second)).toBe(plain);
    expect(first).not.toBe(second);
    expect(first).not.toContain(plain);
  });

  it("refuses a tampered or unreadable value", () => {
    const stored = encryptIdentifier("JY123456C");
    const tampered = `${stored.slice(0, -2)}AA`;
    expect(() => decryptIdentifier(tampered)).toThrow();
    expect(() => decryptIdentifier("not an identifier")).toThrow();
  });
});
