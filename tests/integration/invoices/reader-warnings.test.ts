import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import { approveInvoice, getInvoiceReview, updateInvoiceDraft } from "../../../src/modules/invoices/invoice-review-service";
import { createInvoiceFromOcr } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import { ocrResultFromReading } from "../../../src/modules/invoices/reader-result";
import { purchasesFixture, type PersistenceModeName, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// LH-082: the local reader's warnings reach the invoice review and go once the owner deals with the field. Invented supplier.
describe.each<PersistenceModeName>(["memory", "postgres"])("the local reader's warnings on an invoice (%s)", (mode) => {
  const opened: PurchasesFixture[] = [];
  afterEach(async () => {
    while (opened.length) await opened.pop()!.close();
  });

  it("are kept with the draft, shown in the review and dropped for a field the owner changed", async () => {
    const f = await purchasesFixture(mode);
    opened.push(f);
    const id = randomUUID();
    await f.context.documentRepository.create({
      id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invoice.pdf",
      originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: "2026-01-01T00:00:00.000Z",
    });
    const result = ocrResultFromReading({
      fields: { supplier: "Harbour Paints Ltd", invoiceNumber: "HP-1042", invoiceDate: "2026-03-01", dueDate: null, subtotal: "60.00", taxAmount: "0.00", total: "61.00", currencyReference: "GBP" },
      supplierGstNumber: null,
      lines: [],
      textLayer: true,
      warnings: [{ field: "total", code: "sum_mismatch" }, { field: "lines", code: "too_many_lines" }],
    });
    const created = await createInvoiceFromOcr(f.businessId, id as DocumentId, result, f.deps);
    expect(created).toMatchObject({ reviewState: "needs_review", confidenceData: { total: 0, subtotal: 0.79 } });

    const stored = (await f.context.invoiceRepository.findById(created.id))!;
    expect(stored.readerWarnings).toEqual([{ field: "total", code: "sum_mismatch" }, { field: "lines", code: "too_many_lines" }]);
    expect(stored.confidenceData).not.toHaveProperty("readerWarnings");

    const review = await getInvoiceReview(created.id, f.ownerId, f.deps);
    expect(review.warnings).toEqual([{ field: "total", code: "sum_mismatch" }, { field: "lines", code: "too_many_lines" }]);

    await updateInvoiceDraft({ invoiceId: created.id, fields: { total: "60.00" } }, f.ownerId, f.deps);
    expect((await getInvoiceReview(created.id, f.ownerId, f.deps)).warnings).toEqual([{ field: "lines", code: "too_many_lines" }]);
  }, 60_000);

  it("offer both values until the owner picks one, and the audit says whose was kept, never the value", async () => {
    const f = await purchasesFixture(mode);
    opened.push(f);
    const id = randomUUID();
    await f.context.documentRepository.create({
      id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invoice.pdf",
      originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: "2026-01-01T00:00:00.000Z",
    });
    const created = await createInvoiceFromOcr(f.businessId, id as DocumentId, ocrResultFromReading({
      fields: { supplier: "Harbour Paints Ltd", invoiceNumber: "HP-1043", invoiceDate: "2026-05-01", dueDate: null, subtotal: null, taxAmount: null, total: "£120.60", currencyReference: "GBP" },
      supplierGstNumber: null, lines: [], textLayer: false, warnings: [{ field: "total", code: "readers_disagree" }],
      crossCheck: { readers: ["model-a", "model-b"], complete: true, choices: [
        { field: "total", values: [{ value: "£120.60", readers: [0] }, { value: "£126.00", readers: [1] }] },
        { field: "dueDate", values: [{ value: "", readers: [0] }, { value: "01/06/2026", readers: [1] }] },
      ] },
    }), f.deps);
    expect((await getInvoiceReview(created.id, f.ownerId, f.deps)).choices.map((choice) => choice.field)).toEqual(["total", "dueDate"]);
    await updateInvoiceDraft({ invoiceId: created.id, fields: { total: "126.00" }, coding: [{ headingId: f.headings.fuel, amount: "126.00" }] }, f.ownerId, f.deps);
    expect((await getInvoiceReview(created.id, f.ownerId, f.deps)).choices.map((choice) => choice.field)).toEqual(["dueDate"]);
    await updateInvoiceDraft({ invoiceId: created.id, fields: { supplier: "Harbour Paints Ltd", invoiceDate: "2026-05-01", total: "126.00", currencyReference: "GBP" } }, f.ownerId, f.deps);
    await approveInvoice(created.id, f.ownerId, f.deps, { status: "unpaid" });
    const events = (await f.context.tenancyRepository.listAuditEvents(f.businessId)).filter((event) => event.type === "invoice_reading_checked" && event.entityId === created.id);
    const readers = ["model-a", "model-b"];
    expect(events.map((event) => event.metadata)).toEqual([
      { stage: "saved", readers, choices: [{ field: "total", kept: ["model-b"], confirmed: true }] },
      { stage: "approved", readers, choices: [{ field: "total", kept: ["model-b"], confirmed: true }, { field: "dueDate", kept: ["model-a"], confirmed: false }] },
    ]);
    expect((await getInvoiceReview(created.id, f.ownerId, f.deps)).choices).toEqual([]);
  }, 60_000);

  it("say what the paper looks like when that matters, until the owner says it is a credit note", async () => {
    const f = await purchasesFixture(mode);
    opened.push(f);
    const id = randomUUID();
    await f.context.documentRepository.create({
      id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "credit.pdf",
      originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: "2026-01-01T00:00:00.000Z",
    });
    const created = await createInvoiceFromOcr(f.businessId, id as DocumentId, { ...ocrResultFromReading({
      fields: { supplier: "Harbour Paints Ltd", invoiceNumber: "HP-CN-7", invoiceDate: "2026-03-01", dueDate: null, subtotal: "60.00", taxAmount: "0.00", total: "60.00", currencyReference: "GBP" },
      supplierGstNumber: null,
      lines: [],
      textLayer: true,
      warnings: [],
      paper: { kind: "credit_note", payment: "unsure" },
    }), unproven: true }, f.deps);
    const stored = (await f.context.invoiceRepository.findById(created.id))!;
    expect(stored.readerPaper).toEqual({ kind: "credit_note", payment: "unsure" });
    expect(stored.readerUnproven).toBe(true);
    expect(stored.confidenceData).not.toHaveProperty("readerPaper");
    expect((await getInvoiceReview(created.id, f.ownerId, f.deps)).warnings).toEqual([{ field: "document", code: "paper_credit_note" }, { field: "document", code: "paper_not_proven" }]);
    await updateInvoiceDraft({ invoiceId: created.id, fields: { kind: "credit_note" } }, f.ownerId, f.deps);
    expect((await getInvoiceReview(created.id, f.ownerId, f.deps)).warnings).toEqual([{ field: "document", code: "paper_not_proven" }]);
  }, 60_000);
});
