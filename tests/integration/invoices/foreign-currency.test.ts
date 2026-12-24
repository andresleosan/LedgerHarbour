import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { approveInvoice, getInvoiceReview, updateInvoiceDraft, type DraftFieldPatch } from "../../../src/modules/invoices/invoice-review-service";
import { createInvoiceFromOcr } from "../../../src/modules/invoices/invoice-service";
import { OCR_FIELD_NAMES, type DocumentId, type InvoiceId, type OcrResult } from "../../../src/modules/invoices/ocr-provider";
import { listPendingInvoices } from "../../../src/modules/invoices/pending-invoices";
import { pendingState } from "../../../src/app/(app)/business/[businessId]/invoices/_components/pending-shared";
import { purchasesFixture, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// LH-082: a paper in another currency never goes into the books as pounds because a screen sent its usual "GBP".
describe("a paper in another currency", () => {
  let f: PurchasesFixture;
  beforeAll(async () => { f = await purchasesFixture("postgres"); }, 120_000);
  afterAll(async () => { await f.close(); });

  async function read(currencyReference: string | null, paper: OcrResult["paper"] | null = { kind: "invoice", payment: "unpaid" }) {
    const id = randomUUID();
    await f.context.documentRepository.create({
      id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invented.pdf", originalMimeType: "application/pdf",
      originalSizeBytes: 4, checksum: `checksum-${id}`, status: "needs_review", createdAt: new Date().toISOString(),
    });
    const fields = { supplier: `Invented ${id}`, invoiceNumber: `N-${id}`, invoiceDate: "2026-06-04", dueDate: null, subtotal: null, taxAmount: null, total: "1000.00", currencyReference, expenseCategoryReference: null, notes: null };
    return createInvoiceFromOcr(f.businessId, id as DocumentId, { fields, confidence: Object.fromEntries(OCR_FIELD_NAMES.map((name) => [name, 0.79])) as OcrResult["confidence"], ...(paper ? { paper } : {}) }, f.deps);
  }
  const headingId = async () => (await f.context.headingRepository.listByBusinessId(f.businessId)).find((heading) => heading.group === "expenses" && heading.isActive && !heading.blockedReason)!.id;
  const save = (id: InvoiceId, fields: DraftFieldPatch & { currencyChosen?: boolean }, coding?: Parameters<typeof updateInvoiceDraft>[0]["coding"]) => updateInvoiceDraft({ invoiceId: id, fields, coding }, f.ownerId, f.deps);
  /** What approvePaper sends from the list and from the invoice's own screen: every essential field, with GBP when there is none. */
  async function approveAsTheScreens(id: InvoiceId, currencyReference = "GBP", extra: { currencyChosen?: boolean } = {}) {
    const { supplier } = (await f.context.invoiceRepository.findById(id))!;
    await save(id, { supplier, invoiceDate: "2026-06-04", total: "1000.00", currencyReference, kind: "invoice", ...extra }, [{ headingId: await headingId(), amount: "1000.00", gstTreatment: "outside_scope" }]);
    return approveInvoice(id, f.ownerId, f.deps, { status: "unpaid" });
  }
  const listed = async (id: InvoiceId) => pendingState({ ...(await listPendingInvoices(f.businessId, f.ownerId, f.deps)).invoices.find((invoice) => invoice.id === id)!, headingId: "h1" });

  it.each([["CHF", null], ["USD", "USD"]])("%s waits in the list and is not approved until a person chooses its currency", async (printed, kept) => {
    const { id } = await read(printed);
    expect(await listed(id)).toEqual({ state: "blocked", reason: { kind: "currency" } });
    await expect(approveAsTheScreens(id)).rejects.toMatchObject({ code: "CURRENCY_NOT_CHOSEN" });
    // The default did not touch what the paper says, however many times it is sent.
    await expect(approveAsTheScreens(id, kept ?? "GBP")).rejects.toMatchObject({ code: "CURRENCY_NOT_CHOSEN" });
    expect(await f.context.invoiceRepository.findById(id)).toMatchObject({ currencyReference: kept, reviewState: expect.not.stringMatching("approved") });

    await expect(approveAsTheScreens(id, "GBP", { currencyChosen: true })).resolves.toMatchObject({ reviewState: "approved", currencyReference: "GBP" });
  });

  it("takes the currency edited on its own as chosen, and what follows no longer undoes it", async () => {
    const { id } = await read("CHF");
    expect(await save(id, { currencyReference: "GBP" })).toMatchObject({ currencyReference: "GBP" });
    expect((await getInvoiceReview(id, f.ownerId, f.deps)).warnings.map((warning) => warning.code)).not.toEqual(expect.arrayContaining(["paper_other_currency"]));
    await expect(approveAsTheScreens(id)).resolves.toMatchObject({ reviewState: "approved" });
  });

  it("holds a paper of an older reader, that says nothing of its kind, the same", async () => {
    const { id } = await read("EUR", null);
    await expect(approveAsTheScreens(id)).rejects.toMatchObject({ code: "CURRENCY_NOT_CHOSEN" });
  });

  it("needs only one tap for Jersey pounds, pounds, and a paper that names no currency", async () => {
    for (const printed of ["JEP", "GBP", null]) await expect(approveAsTheScreens((await read(printed)).id)).resolves.toMatchObject({ reviewState: "approved", currencyReference: "GBP" });
  });
});
