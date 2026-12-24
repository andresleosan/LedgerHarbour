import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { getInvoiceReview } from "../../../src/modules/invoices/invoice-review-service";
import { createInvoiceFromOcr } from "../../../src/modules/invoices/invoice-service";
import { OCR_FIELD_NAMES, type DocumentId, type OcrResult } from "../../../src/modules/invoices/ocr-provider";
import { getPurchaseDetail } from "../../../src/modules/purchases/purchases-service";
import { purchasesFixture, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// LH-082: a good reading is never lost for one value the books cannot hold. Against the real database, which refuses them.
describe("a reading with a value the books cannot hold", () => {
  let f: PurchasesFixture;
  beforeAll(async () => { f = await purchasesFixture("postgres"); }, 120_000);
  afterAll(async () => { await f.close(); });

  async function read(changes: Partial<OcrResult["fields"]>) {
    const id = randomUUID();
    await f.context.documentRepository.create({
      id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invented.pdf", originalMimeType: "application/pdf",
      originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: new Date().toISOString(),
    });
    const fields = { supplier: "Invented Supplier", invoiceNumber: `N-${id}`, invoiceDate: "2026-06-04", dueDate: null, subtotal: null, taxAmount: null, total: "10.00", currencyReference: "GBP", expenseCategoryReference: null, notes: null, ...changes };
    const invoice = await createInvoiceFromOcr(f.businessId, id as DocumentId, { fields, confidence: Object.fromEntries(OCR_FIELD_NAMES.map((name) => [name, 0.79])) as OcrResult["confidence"], paper: { kind: "invoice", payment: "unpaid" } }, f.deps);
    const stored = (await f.context.invoiceRepository.findById(invoice.id))!;
    const { warnings } = await getInvoiceReview(invoice.id, f.ownerId, f.deps);
    return { stored, currency: warnings.filter((warning) => warning.field === "currencyReference").map((warning) => warning.code) };
  }

  it("proposes pounds for Jersey pounds and leaves any other unknown currency empty, saying so", async () => {
    const jersey = await read({ currencyReference: "JEP" });
    expect(jersey.stored).toMatchObject({ currencyReference: "GBP", readerCurrency: "jersey", total: "10.00", reviewState: "needs_review" });
    expect(jersey.currency).toEqual(["paper_jersey_pounds"]);
    const francs = await read({ currencyReference: "CHF" });
    expect(francs.stored).toMatchObject({ currencyReference: null, readerCurrency: "other", supplier: "Invented Supplier", total: "10.00" });
    expect(francs.currency).toEqual(["paper_other_currency"]);
    expect(await read({})).toMatchObject({ stored: { currencyReference: "GBP" }, currency: [] });
  });

  it("keeps the discount a paper prints as a line that takes it off, and the lines tie", async () => {
    const id = randomUUID();
    await f.context.documentRepository.create({
      id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invented.pdf", originalMimeType: "application/pdf",
      originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: new Date().toISOString(),
    });
    const fields = { supplier: "Invented Timber", invoiceNumber: `T-${id}`, invoiceDate: "2026-06-04", dueDate: null, subtotal: "90.00", taxAmount: "4.50", total: "94.50", currencyReference: "GBP", expenseCategoryReference: null, notes: null };
    const lines = [{ description: "Oak", quantity: 1, net: "100.00", gst: null, confidence: 0.79 }];
    const invoice = await createInvoiceFromOcr(f.businessId, id as DocumentId, { fields, lines, sumsProven: true, confidence: Object.fromEntries(OCR_FIELD_NAMES.map((name) => [name, 0.79])) as OcrResult["confidence"] }, f.deps);
    const detail = await getPurchaseDetail(invoice.id, f.ownerId, f.deps);
    expect(detail.lines.map((line) => [line.description, line.netPence, line.gstPence])).toEqual([["Oak", 10000, 450], ["Discount", -1000, 0]]);
    expect(detail.reasons).not.toContain("lines_total_mismatch");
  });

  it("leaves out an amount or a date the books cannot hold and keeps the rest", async () => {
    const { stored } = await read({ total: "1000000000000.00", invoiceDate: "0026-06-04" });
    expect(stored).toMatchObject({ total: null, invoiceDate: null, supplier: "Invented Supplier" });
  });
});
