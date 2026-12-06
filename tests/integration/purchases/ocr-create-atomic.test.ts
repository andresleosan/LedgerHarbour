import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import { FakeOcrProvider } from "../../../src/modules/invoices/fake-ocr-provider";
import { createInvoiceFromOcr, INVOICE_ERROR_CODES, InvoiceError } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import { normalizeContactName } from "../../../src/modules/purchases/repository";
import { purchasesFixture, type PersistenceModeName, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// Synthetic books only: invented suppliers, amounts and dates.
describe.each<PersistenceModeName>(["memory", "postgres"])("creating an invoice from a reading is atomic (%s)", (mode) => {
  const opened: PurchasesFixture[] = [];
  afterEach(async () => {
    while (opened.length) await opened.pop()!.close();
  });

  async function readingOf(f: PurchasesFixture) {
    const id = randomUUID();
    await f.context.documentRepository.create({
      id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invoice.pdf",
      originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: "2026-01-01T00:00:00.000Z",
    });
    const result = await new FakeOcrProvider({ reading: { fields: { supplier: "Harbour Fuel Ltd", subtotal: "60.00", taxAmount: "0.00", total: "60.00", invoiceDate: "2026-03-01" }, confidence: { supplier: 0.95, invoiceNumber: 0.95 } } }).extract({ documentId: id, fileName: "invoice.pdf", mimeType: "application/pdf", data: new Uint8Array([1]) });
    return { documentId: id as DocumentId, result };
  }

  it("leaves no invoice behind when the lines or the coding cannot be written", async () => {
    const f = await purchasesFixture(mode);
    opened.push(f);
    const now = new Date().toISOString();
    await f.context.purchasesRepository.createContact({
      id: "contact-fuel", businessId: f.businessId, name: "Harbour Fuel Ltd", normalizedName: normalizeContactName("Harbour Fuel Ltd"), kind: "supplier", email: null, gstNumber: null,
      defaultHeadingId: f.headings.fuel, defaultGstTreatment: "standard", defaultMoneyAccountId: null, mergedIntoId: null, isActive: true, createdAt: now, updatedAt: now,
    });
    const { documentId, result } = await readingOf(f);
    const failing = { ...f.deps, codings: { ...f.context.invoiceCodingRepository, replace: async () => { throw new Error("coding store is down"); } } };
    await expect(createInvoiceFromOcr(f.businessId, documentId, result, failing)).rejects.toThrow();
    expect(await f.context.invoiceRepository.findByDocumentId(documentId)).toBeNull();

    const created = await createInvoiceFromOcr(f.businessId, documentId, result, f.deps);
    expect(await f.context.invoiceCodingRepository.list(f.businessId, created.id)).toHaveLength(1);
  }, 60_000);

  it("gives two concurrent readings of one document the same single invoice", async () => {
    const f = await purchasesFixture(mode);
    opened.push(f);
    const { documentId, result } = await readingOf(f);
    const both = await Promise.all([createInvoiceFromOcr(f.businessId, documentId, result, f.deps), createInvoiceFromOcr(f.businessId, documentId, result, f.deps)]);
    expect(both[0].id).toBe(both[1].id);
    expect((await f.context.invoiceRepository.listByBusinessId(f.businessId)).filter((invoice) => invoice.documentId === documentId)).toHaveLength(1);
  }, 60_000);

  it("refuses a second invoice for the same document at the repository (one invoice per document)", async () => {
    const f = await purchasesFixture(mode);
    opened.push(f);
    const { documentId, result } = await readingOf(f);
    const first = await createInvoiceFromOcr(f.businessId, documentId, result, f.deps);
    const error = await f.context.invoiceRepository.create({ ...first, id: randomUUID() as typeof first.id }).catch((caught) => caught);
    expect(error).toBeInstanceOf(InvoiceError);
    expect(error).toMatchObject({ code: INVOICE_ERROR_CODES.REPOSITORY_CONFLICT });
  }, 60_000);
});
