import { expect, it } from "vitest";
import { WORKER_MAX_RESULT_BYTES, outputSchemaFor } from "../src/contract.ts";

// The app accepts a result body of WORKER_MAX_RESULT_BYTES plus its envelope; the contract
// caps a statement's JSON at WORKER_MAX_RESULT_BYTES, so a valid output always fits.
const statement = (description: string) => ({
  bankName: "Banco Inventado",
  accountNumber: "****0000",
  periodStart: "2026-01-01",
  periodEnd: "2026-12-31",
  openingBalance: "0.00",
  closingBalance: "0.00",
  pages: Array.from({ length: 20 }, (_, i) => ({
    page: i + 1,
    openingBalance: "1,234,567.89",
    closingBalance: "1,234,567.89",
    lines: Array.from({ length: 500 }, () => ({
      date: "31/12/2026",
      description,
      amount: "-1,234,567.89",
      balance: "1,234,567.89",
    })),
  })),
  warnings: [],
});
const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value), "utf8");

it("a full statement (20 pages × 500 lines) with long descriptions is valid and fits the app's limit", () => {
  const full = statement("CARD PAYMENT TO AN INVENTED MERCHANT WITH A FAIRLY LONG DESCRIPTION REF ABCDEFGHIJ AND A SECOND LINE OF TEXT FROM THE PAGE");
  // Larger than the old 2 MiB limit of the result route: the reason the limit moved.
  expect(size(full)).toBeGreaterThan(2 * 1024 * 1024);
  expect(size(full)).toBeLessThanOrEqual(WORKER_MAX_RESULT_BYTES);
  expect(outputSchemaFor("statement_read").safeParse(full).success).toBe(true);
});

it("a statement over the cap is invalid, so the reader reports invalid_answer instead of a 413", () => {
  const over = statement("X".repeat(500));
  expect(size(over)).toBeGreaterThan(WORKER_MAX_RESULT_BYTES);
  expect(outputSchemaFor("statement_read").safeParse(over).success).toBe(false);
});
