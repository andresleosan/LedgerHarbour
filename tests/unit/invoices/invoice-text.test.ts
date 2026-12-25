import { describe, expect, it } from "vitest";

import { inYourFavour, totalText } from "../../../src/app/(app)/business/[businessId]/invoices/_components/invoice-text";

const note = { reviewState: "approved", paymentStatus: "unpaid", voidedAt: null, kind: "credit_note", total: "21.00", currencyReference: "GBP" };

describe("a credit note in the lists", () => {
  it("is money in the owner's favour, not a debt", () => {
    expect(totalText(note)).toBe("-£21.00");
    expect(totalText({ ...note, currencyReference: "EUR" })).toBe("-21.00 EUR");
    expect(inYourFavour(note)).toBe(true);
    for (const change of [{ kind: "invoice" }, { paymentStatus: "paid" }, { voidedAt: "2026-12-01" }, { reviewState: "needs_review" }]) expect(inYourFavour({ ...note, ...change })).toBe(false);
    expect(totalText({ ...note, kind: "invoice" })).toBe("£21.00");
  });
});
