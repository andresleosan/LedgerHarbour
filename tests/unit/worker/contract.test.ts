import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  invoiceReadingSchema,
  lineProposalInputSchema,
  lineProposalOutputSchema,
  outputSchemaFor,
  PROPOSAL_AGREEMENTS,
} from "../../../src/modules/worker/contract";

// The app's copy of the reader contract. Invented values only.
const proposal = { optionId: "c1", reason: "Invented reason.", ruleText: "", source: "local", externalPending: false };
const fields = Object.fromEntries(Object.keys(invoiceReadingSchema.shape.fields.shape).map((key) => [key, null]));
const invoice = { fields, supplierGstNumber: null, lines: [], textLayer: true, warnings: [] };

describe("worker contract", () => {
  it("is byte for byte the reader's contract", () => {
    expect(readFileSync("src/modules/worker/contract.ts")).toEqual(readFileSync("worker/src/contract.ts"));
  });

  it("accepts a proposal with or without agreement, and only the known agreements", () => {
    expect(PROPOSAL_AGREEMENTS).toEqual(["table", "two_pass", "external", "none"]);
    expect(outputSchemaFor("line_proposal").safeParse(proposal).success).toBe(true);
    for (const agreement of PROPOSAL_AGREEMENTS) expect(lineProposalOutputSchema.safeParse({ ...proposal, agreement }).success).toBe(true);
    expect(lineProposalOutputSchema.safeParse({ ...proposal, agreement: "sure" }).success).toBe(false);
  });

  it("accepts an invoice reading with or without checks, all three required when present", () => {
    const checks = { evidence: true, secondReader: false, sums: true };
    expect(outputSchemaFor("invoice_read").safeParse(invoice).success).toBe(true);
    expect(invoiceReadingSchema.safeParse({ ...invoice, checks }).success).toBe(true);
    expect(invoiceReadingSchema.safeParse({ ...invoice, checks: { evidence: true } }).success).toBe(false);
    expect(invoiceReadingSchema.safeParse({ ...invoice, checks: { ...checks, extra: true } }).success).toBe(false);
  });

  it("a proposal may be asked with no owner text", () => {
    const input = {
      line: { date: "2026-01-01", description: "CARD INVENTED SHOP", amountPence: -100 },
      ownerText: "",
      options: [{ id: "c1", kind: "category", label: "Office" }],
      locale: "en",
      privacy: "local",
    };
    expect(lineProposalInputSchema.safeParse(input).success).toBe(true);
  });
});
