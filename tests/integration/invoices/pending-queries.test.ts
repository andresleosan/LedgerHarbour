import { randomUUID } from "node:crypto";

import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { listDocuments } from "../../../src/modules/documents/document-list-service";
import { listInvoices } from "../../../src/modules/invoices/invoice-review-service";
import { createInvoiceFromOcr } from "../../../src/modules/invoices/invoice-service";
import { OCR_FIELD_NAMES, type DocumentId, type OcrResult } from "../../../src/modules/invoices/ocr-provider";
import { listPendingInvoices } from "../../../src/modules/invoices/pending-invoices";
import { purchasesFixture, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// LH-082: how many times the lists of papers and invoices ask the database. Invented suppliers and amounts.
describe("the questions the lists ask the database", () => {
  let f: PurchasesFixture;
  beforeAll(async () => { f = await purchasesFixture("postgres"); }, 120_000);
  afterAll(async () => { await f.close(); });

  async function invoices(count: number) {
    for (let index = 0; index < count; index += 1) {
      const id = randomUUID();
      await f.context.documentRepository.create({
        id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invented.pdf", originalMimeType: "application/pdf",
        originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: new Date().toISOString(),
      });
      const fields = { supplier: `Invented Supplier ${index % 5}`, invoiceNumber: `N-${id}`, invoiceDate: "2026-06-04", dueDate: null, subtotal: null, taxAmount: null, total: `${index + 1}.00`, currencyReference: "GBP", expenseCategoryReference: null, notes: null };
      const result: OcrResult = { fields, confidence: Object.fromEntries(OCR_FIELD_NAMES.map((name) => [name, 0.79])) as OcrResult["confidence"], paper: { kind: "invoice", payment: "unpaid" } };
      await createInvoiceFromOcr(f.businessId, id as DocumentId, result, f.deps);
    }
  }
  async function asked(run: () => Promise<unknown>) {
    const spy = vi.spyOn(PGlite.prototype, "query");
    try { await run(); return spy.mock.calls.length; } finally { spy.mockRestore(); }
  }

  it("do not grow with the invoices, except a few for each row shown", async () => {
    const documents = { tenancyRepository: f.context.tenancyRepository, documentRepository: f.context.documentRepository, invoices: f.context.invoiceRepository, jobs: f.context.jobRepository };
    const review = { ...f.deps, readerSettings: f.context.profileRepository };
    const lists = { documents: () => listDocuments(f.businessId, f.ownerId, documents), invoices: () => listInvoices(f.businessId, f.ownerId, review), pending: () => listPendingInvoices(f.businessId, f.ownerId, review) };
    await invoices(20);
    const few = { documents: await asked(lists.documents), invoices: await asked(lists.invoices), pending: await asked(lists.pending) };
    await invoices(60);
    const many = { documents: await asked(lists.documents), invoices: await asked(lists.invoices), pending: await asked(lists.pending) };
    console.info("questions to the database", { few, many });
    expect(many.documents).toBe(few.documents);
    expect(many.invoices).toBe(few.invoices);
    expect(many.documents).toBeLessThan(15);
    expect(many.invoices).toBeLessThan(15);
    // 50 rows shown: before, each one read every invoice of the business (5,754 questions with 50 invoices).
    expect(many.pending).toBeLessThan(30 + 50 * 5);
    expect((await listPendingInvoices(f.businessId, f.ownerId, review)).total).toBe(80);
  }, 120_000);
});
