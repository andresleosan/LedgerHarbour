import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it } from "vitest";

import { suggestInvoiceCategory } from "../../../src/modules/invoices/category-suggestion";
import { settleInvoiceCategory, settleInvoiceReading, type InvoiceSettleDependencies } from "../../../src/modules/invoices/invoice-reading";
import { getInvoiceReview, updateInvoiceDraft } from "../../../src/modules/invoices/invoice-review-service";
import { approveInvoice, type Invoice } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import type { StoredFact } from "../../../src/modules/profile/repository";
import { normalizeContactName } from "../../../src/modules/purchases/repository";
import { READER_AUTO_ACCEPT_KEY } from "../../../src/modules/worker/auto-accept";
import type { InvoiceReading } from "../../../src/modules/worker/contract";
import { autoInvoicePayload, autoInvoiceSubject, proposalInputOf } from "../../../src/modules/worker/auto-proposal";
import { createAutoClassifyRateLimiter } from "../../../src/modules/security/rate-limit";
import { createMemoryWorkerJobStore, createWorkerQueue, type WorkerJob } from "../../../src/modules/worker/queue";
import { WorkerStatementAi } from "../../../src/modules/ai/worker-statement-ai";
import { purchasesFixture, type PurchasesFixture } from "../../helpers/synthetic/purchases";

// LH-082 (AUT-4): an invoice read by the local reader is entered by itself only when the business turned auto-accept on
// and the reading leaves no doubt. Invented suppliers, numbers and amounts only.
const SUPPLIER = "Invented Harbour Supplies";
// A text PDF: checked against its text layer. A photo: read twice.
const verified = { evidence: true, secondReader: false, sums: true };
const photoVerified = { evidence: false, secondReader: true, sums: true };

const reading = (changes: Partial<InvoiceReading["fields"]> = {}, extra: Partial<InvoiceReading> = {}): InvoiceReading => ({
  fields: { supplier: SUPPLIER, invoiceNumber: "INV-1001", invoiceDate: "2026-11-04", dueDate: "2026-12-04", subtotal: "100.00", taxAmount: "0.00", total: "100.00", currencyReference: "GBP", ...changes },
  supplierGstNumber: null,
  lines: [],
  textLayer: true,
  warnings: [],
  checks: verified,
  paper: { kind: "invoice", payment: "unpaid" },
  ...extra,
});

const fact = (value: string) => ({ id: "fact-1", businessId: "unused", key: READER_AUTO_ACCEPT_KEY, value, effectiveFrom: "2026-01-01", answeredBy: null, createdAt: "2026-01-01T00:00:00.000Z" } as unknown as StoredFact);

describe("an invoice read by the local reader, with the business's auto-accept", () => {
  const opened: PurchasesFixture[] = [];
  afterEach(async () => {
    while (opened.length) await opened.pop()!.close();
  });

  async function world(options: { autoAccept?: "on" | "off" | null; knownSupplier?: boolean } = {}) {
    const f = await purchasesFixture("memory");
    opened.push(f);
    // The memory stores outlive one test: each world has its own supplier.
    const supplier = `${SUPPLIER} ${randomUUID().slice(0, 8)}`;
    const contactId = `contact-${randomUUID()}`;
    if (options.knownSupplier !== false) {
      const now = new Date().toISOString();
      await f.context.purchasesRepository.createContact({
        id: contactId, businessId: f.businessId, name: supplier, normalizedName: normalizeContactName(supplier), kind: "supplier", email: null, gstNumber: null,
        defaultHeadingId: f.headings.fuel, defaultGstTreatment: "standard", defaultMoneyAccountId: null, mergedIntoId: null, isActive: true, createdAt: now, updatedAt: now,
      });
    }
    const mode = options.autoAccept === undefined ? "on" : options.autoAccept;
    const deps: InvoiceSettleDependencies = {
      tenancyRepository: f.deps.tenancyRepository!, documentRepository: f.deps.documentRepository!, invoices: f.deps.invoices!, jobs: f.context.jobRepository,
      transaction: f.deps.transaction, codings: f.deps.codings, headings: f.deps.headings, money: f.deps.money, ledger: f.deps.ledger, purchases: f.deps.purchases, profileReader: f.deps.profileReader,
      readerSettings: { listFacts: async () => (mode === null ? [] : [fact(mode)]) },
    };
    /** A paper being read, uploaded by the owner, and the reader's answer for it settled. Settling never throws. */
    const settle = async (given: InvoiceReading): Promise<Invoice> => {
      const delivered = given.fields.supplier === SUPPLIER ? { ...given, fields: { ...given.fields, supplier } } : given;
      const id = randomUUID();
      await f.context.documentRepository.create({
        id, businessId: f.businessId, uploaderId: f.ownerId, privateObjectKey: `private/${id}`, originalFileName: "invented.pdf",
        originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: `checksum-${id}`, status: "processing", createdAt: "2026-11-05T00:00:00.000Z",
      });
      const job: WorkerJob = {
        id: randomUUID(), businessId: f.businessId, kind: "invoice_read", subjectId: id, status: "claimed", attempts: 1, payload: null, failure: null, workerId: "pc-1",
        leaseUntil: null, progressPage: null, progressPages: null, createdAt: "2026-11-05T00:00:00.000Z", updatedAt: "2026-11-05T00:00:00.000Z", expiresAt: "2026-11-06T00:00:00.000Z",
      };
      await expect(settleInvoiceReading(job, { ok: true, output: delivered }, deps)).resolves.toBeUndefined();
      return (await f.context.invoiceRepository.findByDocumentId(id as DocumentId))!;
    };
    const approvals = async () => (await f.context.tenancyRepository.listAuditEvents(f.businessId)).filter((event) => event.type === "invoice_approved");
    const documentStatus = (invoice: Invoice) => f.context.documentRepository.getStatus(invoice.documentId);
    return { f, deps, settle, approvals, documentStatus, supplier, contactId };
  }

  it("enters a verified reading from a known supplier as not paid yet, in the uploader's name and marked as the reader's", async () => {
    const { f, settle, approvals, documentStatus, contactId } = await world();
    const invoice = await settle(reading());
    expect(invoice).toMatchObject({ reviewState: "approved", paymentStatus: "unpaid", kind: "invoice", contactId, approvedBy: "reader" });
    expect(await documentStatus(invoice)).toBe("approved");
    expect(await f.context.invoiceCodingRepository.list(f.businessId, invoice.id)).toEqual([expect.objectContaining({ headingId: f.headings.fuel, amount: "100.00" })]);
    expect((await approvals()).map((event) => [event.entityId, event.actorId, event.metadata])).toEqual([[invoice.id, f.ownerId, { paymentStatus: "unpaid", by: "reader" }]]);
    // Not paid yet: no money moved; it is a payable, offered against the bank lines later.
    expect(await f.context.moneyRepository.listInvoiceMovements(f.businessId, invoice.id)).toEqual([]);
  });

  it("enters a photo whose every value a second, different model found, and says nothing of it", async () => {
    const { f, settle, approvals } = await world();
    const invoice = await settle(reading({}, { checks: photoVerified, textLayer: false, independentReading: true }));
    expect(invoice).toMatchObject({ reviewState: "approved", paymentStatus: "unpaid", approvedBy: "reader" });
    expect(await approvals()).toHaveLength(1);
    expect((await getInvoiceReview(invoice.id, f.ownerId, f.deps)).warnings).toEqual([]);
  });

  it("enters a PDF with text whether or not the reader says anything of a second model", async () => {
    for (const independentReading of [undefined, true, false]) {
      const { settle } = await world();
      expect((await settle(reading({}, independentReading === undefined ? {} : { independentReading }))).reviewState).toBe("approved");
    }
  });

  it.each<[string, Partial<InvoiceReading["fields"]>, Partial<InvoiceReading>, string | null]>([
    ["a credit note", {}, { paper: { kind: "credit_note", payment: "unpaid" } }, "paper_credit_note"],
    ["in dollars", { currencyReference: "USD" }, {}, "paper_not_pounds"],
    ["already paid", {}, { paper: { kind: "invoice", payment: "paid" } }, "paper_paid"],
    ["one whose sums were not checked", {}, { checks: { ...photoVerified, sums: false } }, null],
    ["one with a warning", {}, { warnings: [{ field: "dueDate", code: "readers_disagree" }] }, "readers_disagree"],
    ["from a reader that does not say which checks it ran", {}, { checks: undefined }, null],
  ])("waits for the person with a photo a second model confirmed when it is %s", async (_name, fields, extra, note) => {
    const { f, settle, approvals } = await world();
    const given = reading(fields, { checks: photoVerified, textLayer: false, independentReading: true, ...extra });
    if (given.checks === undefined) delete given.checks;
    const invoice = await settle(given);
    expect(invoice.reviewState).not.toBe("approved");
    expect(await approvals()).toEqual([]);
    expect((await getInvoiceReview(invoice.id, f.ownerId, f.deps)).warnings.map((warning) => warning.code)).toEqual(note ? [note] : []);
  });

  it.each([undefined, false])("waits for the person with a photo when the second model's answer is %s, even when the same model agreed with itself, and says why only with the setting on", async (independentReading) => {
    for (const autoAccept of ["on", "off"] as const) {
      const { f, settle, approvals } = await world({ autoAccept });
      const invoice = await settle(reading({}, { checks: photoVerified, textLayer: false, ...(independentReading === undefined ? {} : { independentReading }) }));
      expect(invoice.reviewState).not.toBe("approved");
      expect(await approvals()).toEqual([]);
      expect((await getInvoiceReview(invoice.id, f.ownerId, f.deps)).warnings).toEqual(autoAccept === "on" ? [{ field: "document", code: "paper_not_proven" }] : []);
    }
  });

  const noCurrency = { field: "currencyReference", code: "paper_no_currency" };
  const notPounds = { field: "document", code: "paper_not_pounds" };
  it.each<[string | null, object]>([["USD", notPounds], ["EUR", notPounds], ["€", notPounds], ["CHF", notPounds], [null, noCurrency], ["pounds?", noCurrency]])("waits for the person when the currency is %s, not pounds, and says why", async (currencyReference, note) => {
    const { f, settle, approvals } = await world();
    const invoice = await settle(reading({ currencyReference }));
    expect(invoice.reviewState).not.toBe("approved");
    expect(await approvals()).toEqual([]);
    expect((await getInvoiceReview(invoice.id, f.ownerId, f.deps)).warnings).toEqual([note]);
  });

  it("waits for the person only when the business turned it off", async () => {
    expect((await (await world({ autoAccept: null })).settle(reading())).reviewState).toBe("approved");
    for (const autoAccept of ["off"] as const) {
      const { settle, approvals, documentStatus } = await world({ autoAccept });
      const invoice = await settle(reading());
      expect(invoice.reviewState).not.toBe("approved");
      expect(await documentStatus(invoice)).toBe("needs_review");
      expect(await approvals()).toEqual([]);
    }
  });

  it("waits for the person when the reader flagged a field", async () => {
    const { settle, approvals } = await world();
    expect((await settle(reading({}, { warnings: [{ field: "dueDate", code: "not_in_document" }] }))).reviewState).not.toBe("approved");
    expect(await approvals()).toEqual([]);
  });

  it("waits for the person while two readers differ or one did not finish, though every other check passed", async () => {
    const { settle, approvals } = await world();
    const crossCheck = { readers: ["model-a", "model-b"], complete: true, choices: [] };
    const differ = [{ field: "dueDate", values: [{ value: "2026-12-04", readers: [0] }, { value: "", readers: [1] }] }];
    for (const doubt of [{ ...crossCheck, choices: differ }, { ...crossCheck, complete: false }]) {
      expect((await settle(reading({ invoiceNumber: `INV-${randomUUID().slice(0, 6)}` }, { crossCheck: doubt }))).reviewState).not.toBe("approved");
    }
    // One model asked twice proves nothing, nor two that agree while something carries a warning.
    const photo = { checks: photoVerified, textLayer: false };
    expect((await settle(reading({ invoiceNumber: "INV-76" }, { ...photo, crossCheck: { ...crossCheck, readers: ["model-a", "model-a"] } }))).reviewState).not.toBe("approved");
    expect((await settle(reading({ invoiceNumber: "INV-75" }, { ...photo, crossCheck, independentReading: false, warnings: [{ field: "invoiceDate", code: "readers_disagree" }] }))).reviewState).not.toBe("approved");
    expect(await approvals()).toEqual([]);
    // Two different models that agree on everything are proof enough, also when the copying model could not help.
    expect((await settle(reading({ invoiceNumber: "INV-77", invoiceDate: "2026-11-06" }, { ...photo, crossCheck, independentReading: false }))).reviewState).toBe("approved");
    expect((await settle(reading({ invoiceNumber: "INV-88", invoiceDate: "2026-11-05" }, { crossCheck }))).reviewState).toBe("approved");
  });

  it("waits for the person when the reader does not say its checks ran, or one of them did not", async () => {
    const { settle, approvals } = await world();
    const unchecked = reading();
    delete (unchecked as { checks?: unknown }).checks;
    expect((await settle(unchecked)).reviewState).not.toBe("approved");
    // A mixed paper (neither every block with text nor every block an image), sums not checked, or nothing checked.
    for (const failed of [{ evidence: false, secondReader: false, sums: true }, { ...verified, sums: false }, { ...photoVerified, sums: false }, { evidence: false, secondReader: false, sums: false }]) {
      expect((await settle(reading({ invoiceNumber: `INV-${randomUUID().slice(0, 6)}` }, { checks: failed }))).reviewState).not.toBe("approved");
    }
    expect(await approvals()).toEqual([]);
  });

  it.each<[string, InvoiceReading["paper"], string[]]>([
    ["a credit note", { kind: "credit_note", payment: "unpaid" }, ["paper_credit_note"]],
    ["an invoice that shows it was paid", { kind: "invoice", payment: "paid" }, ["paper_paid"]],
    ["a paid receipt", { kind: "receipt", payment: "paid" }, ["paper_paid"]],
    ["a receipt that does not show a payment", { kind: "receipt", payment: "unpaid" }, ["paper_receipt"]],
    ["a receipt whose payment is not clear", { kind: "receipt", payment: "unsure" }, ["paper_receipt", "paper_payment_unsure"]],
    ["a delivery note, a quote or a statement of account", { kind: "other", payment: "unpaid" }, ["paper_other"]],
    ["a paper it is not sure about", { kind: "unsure", payment: "unpaid" }, ["paper_kind_unsure"]],
    ["an invoice whose payment is not clear", { kind: "invoice", payment: "unsure" }, ["paper_payment_unsure"]],
    ["one it cannot tell anything about", { kind: "unsure", payment: "unsure" }, ["paper_kind_unsure", "paper_payment_unsure"]],
    ["a paper an older reader says nothing about", undefined, []],
  ])("waits for the person when the paper is %s, and says so when the reader saw it", async (_name, paper, notes) => {
    const { f, settle, approvals, documentStatus } = await world();
    const given = reading({}, { paper });
    if (!paper) delete given.paper;
    const invoice = await settle(given);
    expect(invoice.reviewState).not.toBe("approved");
    expect(invoice.approvedBy).toBeUndefined();
    expect(await documentStatus(invoice)).toBe("needs_review");
    expect(await approvals()).toEqual([]);
    expect((await getInvoiceReview(invoice.id, f.ownerId, f.deps)).warnings).toEqual(notes.map((code) => ({ field: "document", code })));
    // With the setting off the paper says the same: approving it as not paid yet would be as wrong.
    const off = await world({ autoAccept: "off" });
    const byHand = await off.settle(given);
    expect((await getInvoiceReview(byHand.id, off.f.ownerId, off.f.deps)).warnings).toEqual(notes.map((code) => ({ field: "document", code })));
  });

  it("waits for the person when a required field is missing", async () => {
    const { settle, approvals } = await world();
    expect((await settle(reading({ invoiceNumber: null }))).reviewState).not.toBe("approved");
    expect(await approvals()).toEqual([]);
  });

  it("waits for the person when the supplier is new, or known without a category and GST treatment", async () => {
    const newSupplier = [{ field: "document", code: "paper_new_supplier" }];
    const fresh = await world({ knownSupplier: false });
    const unknown = await fresh.settle(reading());
    expect(unknown.reviewState).not.toBe("approved");
    expect((await getInvoiceReview(unknown.id, fresh.f.ownerId, fresh.deps)).warnings).toEqual(newSupplier);
    expect(await fresh.approvals()).toEqual([]);

    const half = await world();
    const contact = (await half.f.context.purchasesRepository.findContactByName(half.f.businessId, half.supplier))!;
    await half.f.context.purchasesRepository.updateContact({ ...contact, defaultGstTreatment: null });
    const halfKnown = await half.settle(reading());
    expect(halfKnown.reviewState).not.toBe("approved");
    expect(await half.approvals()).toEqual([]);
    expect((await getInvoiceReview(halfKnown.id, half.f.ownerId, half.deps)).warnings).toEqual(newSupplier);

    // With the setting off every reading waits, so a new supplier explains nothing.
    const off = await world({ autoAccept: "off", knownSupplier: false });
    expect((await getInvoiceReview((await off.settle(reading())).id, off.f.ownerId, off.deps)).warnings).toEqual([]);
  });

  describe("from a new supplier", () => {
    const crossCheck = { readers: ["model-a", "model-b"], complete: true, choices: [] };
    /** The paper read, and the reader's answer about its category. */
    async function arrive(given: InvoiceReading, agreement: "table" | "external" | "two_pass" = "external", pick: "fuel" | "equity" = "fuel") {
      const w = await world({ knownSupplier: false });
      const queue = createWorkerQueue(createMemoryWorkerJobStore(), { onEnd: (job, outcome) => settleInvoiceCategory(job, outcome, w.deps) });
      w.deps.classifier = new WorkerStatementAi(queue);
      const invoice = await w.settle(given);
      expect(invoice.reviewState).not.toBe("approved");
      const job = await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 });
      if (job) {
        const { input, invoice: about } = autoInvoicePayload(job.payload)!;
        // The reader is told who sold it and for how much, never the app's own notes.
        expect(proposalInputOf(job)).toEqual(input);
        if (!about.onlyPropose) expect(input.options.every((option) => /\((expenses|cost_of_sales)\)$/.test(option.label))).toBe(true);
        const optionId = pick === "fuel" ? Object.keys(about.categories).find((id) => about.categories[id] === w.f.headings.fuel)! : "owner";
        await queue.complete(job.id, "pc-1", { optionId, reason: "Invented reason.", ruleText: "", source: "external", externalPending: false, agreement });
      }
      // An invoice with another doubt is asked about too, only to have a category to propose.
      return { ...w, asked: job !== null && !autoInvoicePayload(job.payload)!.invoice.onlyPropose, invoice: (await w.f.context.invoiceRepository.findById(invoice.id))! };
    }

    it("enters by itself with the category the reader is sure of, and teaches the supplier nothing", async () => {
      const { f, invoice, asked, approvals } = await arrive(reading({}, { crossCheck }));
      expect(asked).toBe(true);
      expect(invoice).toMatchObject({ reviewState: "approved", paymentStatus: "unpaid", approvedBy: "reader" });
      expect(await f.context.invoiceCodingRepository.list(f.businessId, invoice.id)).toEqual([expect.objectContaining({ headingId: f.headings.fuel, amount: "100.00" })]);
      expect((await approvals()).map((event) => event.metadata)).toEqual([{ paymentStatus: "unpaid", by: "reader" }]);
      expect(await f.context.purchasesRepository.findContactById(f.businessId, invoice.contactId!)).toMatchObject({ defaultHeadingId: null });
    });

    it.each<[string, InvoiceReading, boolean]>([
      ["was read by one model only", reading(), false],
      ["was not read whole by both", reading({}, { crossCheck: { ...crossCheck, complete: false } }), false],
      ["is of more than £1,000", reading({ subtotal: "1000.01", total: "1000.01" }, { crossCheck }), false],
      ["is a paid receipt", reading({}, { crossCheck, paper: { kind: "receipt", payment: "paid" } }), false],
      ["is in euros", reading({ currencyReference: "EUR" }, { crossCheck }), false],
    ])("waits without asking to enter it when it %s", async (_name, given, asks) => {
      const { invoice, asked, approvals } = await arrive(given);
      expect(asked).toBe(asks);
      expect(invoice.reviewState).not.toBe("approved");
      expect(await approvals()).toEqual([]);
    });

    it("waits as it was, with no category, when the reader is not sure of it or answers outside the list", async () => {
      for (const [agreement, pick] of [["two_pass", "fuel"], ["external", "equity"]] as const) {
        const { f, invoice, asked } = await arrive(reading({}, { crossCheck }), agreement, pick);
        expect(asked).toBe(true);
        expect(invoice.reviewState).not.toBe("approved");
        expect(await f.context.invoiceCodingRepository.list(f.businessId, invoice.id)).toEqual([]);
      }
    });
  });

  describe("a category ready before the owner opens an invoice that waits (LH-082)", () => {
    async function waiting(options: Parameters<typeof world>[0] = { autoAccept: "off", knownSupplier: false }, extra: Partial<InvoiceReading> = {}) {
      const w = await world(options);
      const queue = createWorkerQueue(createMemoryWorkerJobStore(), { onEnd: (job, outcome) => settleInvoiceCategory(job, outcome, w.deps) });
      w.deps.classifier = new WorkerStatementAi(queue);
      const invoice = await w.settle(reading({}, extra));
      const answer = async (heading: "fuel" | null) => {
        const job = (await queue.claim({ workerId: "pc-1", kinds: ["line_proposal"], waitMs: 0 }))!;
        const { categories } = autoInvoicePayload(job.payload)!.invoice;
        const optionId = heading ? Object.keys(categories).find((id) => categories[id] === w.f.headings[heading])! : "none";
        await queue.complete(job.id, "pc-1", { optionId, reason: "Invented reason.", ruleText: "", source: "local", externalPending: false, agreement: "none" });
      };
      const review = () => getInvoiceReview(invoice.id, w.f.ownerId, w.f.deps);
      const asked = () => queue.activeFor("line_proposal", autoInvoiceSubject(invoice.id));
      return { ...w, queue, invoice, answer, review, asked };
    }

    it("shows the reader's as a proposal only: nothing is coded, approved or learnt", async () => {
      const { f, invoice, answer, review, approvals } = await waiting();
      await answer("fuel");
      expect(await review()).toMatchObject({ coding: [], suggestedHeadingId: f.headings.fuel, suggestedBy: "reader", invoice: { reviewState: invoice.reviewState, updatedAt: invoice.updatedAt } });
      expect(await approvals()).toEqual([]);
      expect(await f.context.purchasesRepository.findContactById(f.businessId, invoice.contactId!)).toMatchObject({ defaultHeadingId: null });
      // The screen that still asks gets it at once, without the reader.
      const ai = { proposeForLine: async () => { throw new Error("asked again"); } } as unknown as WorkerStatementAi;
      expect(await suggestInvoiceCategory(invoice.id, "es", f.ownerId, { ...f.deps, ai })).toEqual({ headingId: f.headings.fuel });
    });

    it("asks for it apart from the questions of the bank's lines", async () => {
      const w = await waiting();
      const bank = createAutoClassifyRateLimiter();
      expect(await bank.limit(w.f.businessId)).toMatchObject({ success: true, remaining: 299 });
      for (let count = 0; count < 300; count += 1) await bank.limit(w.f.businessId);
      // The bank's are used up, and the next invoice still gets its own.
      const next = await w.settle(reading({ supplier: "Another Invented Supplier", invoiceNumber: "INV-9" }));
      expect(await w.queue.activeFor("line_proposal", autoInvoiceSubject(next.id))).not.toBeNull();
    });

    it("says it is the one used with the supplier only when a person approved it", async () => {
      const { f, invoice, review, settle } = await waiting();
      const { travel, fuel } = { travel: Object.values(f.headings).find((id) => id !== f.headings.fuel)!, fuel: f.headings.fuel };
      const filed = async (number: string, headingId: string, changes: Partial<Invoice>) => {
        const other = await settle(reading({ invoiceNumber: number }));
        await f.context.invoiceCodingRepository.replace(f.businessId, other.id, [{ headingId, amount: "100.00" }], new Date().toISOString());
        await f.context.invoiceRepository.updateIfUnchanged({ ...other, ...changes, updatedAt: new Date(Date.now() + 1000).toISOString() }, other.reviewState, other.updatedAt);
      };
      // One still waiting, and one the reader entered by itself.
      await filed("INV-3", fuel, {});
      expect(await review()).toMatchObject({ suggestedHeadingId: fuel, suggestedBy: "reader" });
      await filed("INV-4", fuel, { reviewState: "approved", approvedBy: "reader" });
      expect(await review()).toMatchObject({ suggestedHeadingId: fuel, suggestedBy: "reader" });
      // The person's word comes before a later one of the reader's.
      await filed("INV-5", travel, { reviewState: "approved" });
      await filed("INV-6", fuel, { reviewState: "approved", approvedBy: "reader" });
      expect(await review()).toMatchObject({ suggestedHeadingId: travel, suggestedBy: "supplier" });
      expect(invoice.reviewState).not.toBe("approved");
    });

    it("never touches what the owner chose or approved meanwhile", async () => {
      const { f, invoice, answer, review } = await waiting();
      const own = Object.values(f.headings).find((id) => id !== f.headings.fuel)!;
      await f.context.invoiceCodingRepository.replace(f.businessId, invoice.id, [{ headingId: own, amount: "100.00" }], new Date().toISOString());
      await answer("fuel");
      expect((await review()).coding).toEqual([expect.objectContaining({ headingId: own })]);
    });

    it("uses the supplier's own category without asking, and asks nothing about a paper that is no invoice", async () => {
      const { f, deps, supplier, contactId, settle, queue } = await waiting();
      const contact = (await f.context.purchasesRepository.findContactByName(f.businessId, supplier))!;
      await f.context.purchasesRepository.updateContact({ ...contact, defaultHeadingId: f.headings.fuel });
      // Lines that do not add up leave no coding, so the category is still to be proposed.
      const lines = [{ description: "Item", quantity: 1, net: "60.00", gst: "0.00" }, { description: "Item", quantity: 1, net: "10.00", gst: "0.00" }];
      const known = await settle(reading({ invoiceNumber: "INV-2" }, { lines }));
      expect(await queue.activeFor("line_proposal", autoInvoiceSubject(known.id))).toBeNull();
      expect(await getInvoiceReview(known.id, f.ownerId, deps)).toMatchObject({ suggestedHeadingId: f.headings.fuel });
      expect(contactId).toBeTruthy();
      expect(await (await waiting(undefined, { paper: { kind: "other", payment: "unpaid" } })).asked()).toBeNull();
    });

    it("leaves the queue when the owner asks first, and the answer they get is kept", async () => {
      const { f, invoice, asked, queue, review } = await waiting();
      expect(await asked()).not.toBeNull();
      class Answering extends WorkerStatementAi {
        async proposeForLine(request: Parameters<WorkerStatementAi["proposeForLine"]>[0]) {
          return { optionId: request.options[0].id, reason: "", ruleText: "", source: "local" as const, externalPending: false };
        }
      }
      const { headingId } = await suggestInvoiceCategory(invoice.id, "es", f.ownerId, { ...f.deps, ai: new Answering(queue) });
      expect(headingId).toBeTruthy();
      expect(await asked()).toBeNull();
      expect((await review()).suggestedHeadingId).toBe(headingId);
    });
  });

  it("waits for the person when the total is far more than a person ever approved from that supplier, and says why (LH-082)", async () => {
    const { f, deps, settle } = await world();
    const of = (total: string) => reading({ invoiceNumber: `INV-${randomUUID().slice(0, 6)}`, subtotal: total, total });
    const codes = async (invoice: Invoice) => (await getInvoiceReview(invoice.id, f.ownerId, deps)).warnings.map((warning) => warning.code);
    const first = await settle(of("1200.00"));
    expect(first.reviewState).not.toBe("approved");
    expect(await codes(first)).toEqual(["paper_unusual_total"]);
    // What the reader entered by itself is nobody's word on what the supplier bills.
    expect((await settle(of("900.00"))).approvedBy).toBe("reader");
    expect((await settle(of("2000.00"))).reviewState).not.toBe("approved");
    await updateInvoiceDraft({ invoiceId: first.id, fields: { supplier: first.supplier!, invoiceNumber: first.invoiceNumber!, invoiceDate: first.invoiceDate!, total: first.total!, currencyReference: first.currencyReference! } }, f.ownerId, f.deps);
    await approveInvoice(first.id, f.ownerId, deps, { status: "unpaid" });
    expect((await settle(of("3600.00"))).reviewState).toBe("approved");
    const big = await settle(of("3600.01"));
    expect(big.reviewState).not.toBe("approved");
    expect(await codes(big)).toEqual(["paper_unusual_total"]);
  });

  it("waits for the person when the coding cannot cover the total", async () => {
    const { settle, approvals } = await world();
    // Lines that do not add up to the document leave no coding to approve with.
    const lines = [{ description: "Item", quantity: 1, net: "60.00", gst: "0.00" }, { description: "Item", quantity: 1, net: "10.00", gst: "0.00" }];
    expect((await settle(reading({}, { lines }))).reviewState).not.toBe("approved");
    expect(await approvals()).toEqual([]);
  });

  it("enters an invoice whose lines pass the subtotal by the discount it prints, and not by one nobody could explain", async () => {
    const { settle, approvals } = await world();
    const given = { lines: [{ description: "Item", quantity: 1, net: "110.00", gst: null }] };
    expect((await settle(reading({}, given))).reviewState).toBe("approved");
    expect(await approvals()).toHaveLength(1);
    const unexplained = await settle(reading({ invoiceNumber: "INV-7", invoiceDate: "2026-11-05" }, { ...given, warnings: [{ field: "lines", code: "sum_mismatch" }] }));
    expect(unexplained.reviewState).not.toBe("approved");
  });

  it("waits for the person when the approval itself has a review reason (GST claimed without the supplier's number)", async () => {
    const { f, settle, approvals } = await world();
    f.setRegistered(true);
    const invoice = await settle(reading({ subtotal: "250.00", taxAmount: "12.50", total: "262.50" }));
    expect(invoice.reviewState).not.toBe("approved");
    expect(await approvals()).toEqual([]);
  });

  it("waits for the person when the invoice is dated outside the open year", async () => {
    const { settle, approvals } = await world();
    expect((await settle(reading({ invoiceDate: "2027-01-04" }))).reviewState).not.toBe("approved");
    expect(await approvals()).toEqual([]);
  });

  it("waits for the person when the invoice may already be in the books (same supplier and number, or same total on the same day)", async () => {
    const { f, settle, approvals } = await world();
    const first = await settle(reading());
    expect(first.reviewState).toBe("approved");
    for (const again of [reading(), reading({ invoiceNumber: "INV-2002" })]) {
      const waits = await settle(again);
      expect(waits.reviewState).not.toBe("approved");
      expect((await getInvoiceReview(waits.id, f.ownerId, f.deps)).warnings).toEqual([{ field: "document", code: "paper_possible_duplicate" }]);
    }
    // The one already approved asks nothing.
    expect((await getInvoiceReview(first.id, f.ownerId, f.deps)).warnings).toEqual([]);
    // Same supplier and total on another day, with another number: a monthly bill, not a duplicate.
    expect((await settle(reading({ invoiceNumber: "INV-3003", invoiceDate: "2026-12-04" }))).reviewState).toBe("approved");
    expect(await approvals()).toHaveLength(2);
  });

  const filed = { field: "document", code: "paper_payment_filed" };
  /** A bank line of the business already filed under a category, by hand, by a rule or by the reader: the books do not care who. */
  async function bankLine(f: PurchasesFixture, date: string, amount: string, headingId: string | null = f.headings.phone) {
    const now = new Date().toISOString();
    return f.context.moneyRepository.createMovement({
      id: randomUUID(), businessId: f.businessId, financialYearId: f.yearId, moneyAccountId: f.bankAccountId, movementDate: date, narrative: "TPV 4471", headingId, amount,
      origin: "statement", sourceInvoiceId: null, transferGroupId: null, sourceRef: `stmt:${randomUUID()}`, createdBy: f.ownerId, createdAt: now, updatedAt: now, deletedAt: null,
    });
  }

  it.each<[string, string, string, boolean]>([
    ["the same amount days later", "2026-11-10", "-100.00", true],
    ["the same amount some weeks before", "2026-10-20", "-100.00", true],
    ["another amount", "2026-11-10", "-100.01", false],
    ["the same amount coming in", "2026-11-10", "100.00", false],
    ["the same amount long before", "2026-08-01", "-100.00", false],
  ])("looks at the bank lines that already have a category: %s", async (_name, date, amount, waits) => {
    const { f, settle, approvals, deps } = await world();
    await bankLine(f, date, amount);
    const invoice = await settle(reading());
    expect(invoice.reviewState === "approved").toBe(!waits);
    expect(await approvals()).toHaveLength(waits ? 0 : 1);
    expect((await getInvoiceReview(invoice.id, f.ownerId, { ...f.deps, readerSettings: deps.readerSettings })).warnings).toEqual(waits ? [filed] : []);
  });

  it("does not wait for a bank line that has no category yet: it is offered against the invoice afterwards", async () => {
    const { f, settle } = await world();
    await bankLine(f, "2026-11-10", "-100.00", null);
    expect((await settle(reading())).reviewState).toBe("approved");
  });

  it("tells the person too, with the setting off, that the payment may already be filed", async () => {
    const { f, settle } = await world({ autoAccept: "off" });
    await bankLine(f, "2026-11-10", "-100.00");
    expect((await getInvoiceReview((await settle(reading())).id, f.ownerId, f.deps)).warnings).toEqual([filed]);
  });

  it("shows a possible duplicate with the setting off too, whoever read the paper, and not once the other one is voided", async () => {
    const { f, settle } = await world({ autoAccept: "off" });
    // Both may be stored within one millisecond: this one came before.
    const first = { ...await settle(reading()), createdAt: "2026-11-05T00:00:00.000Z" };
    await f.context.invoiceRepository.update(first);
    const older = reading();
    delete older.paper;
    const second = await settle(older);
    expect(await getInvoiceReview(second.id, f.ownerId, f.deps)).toMatchObject({ warnings: [{ field: "document", code: "paper_possible_duplicate" }], repeats: first.id });
    // Only the later one is told; approving the later one first turns it round.
    expect(await getInvoiceReview(first.id, f.ownerId, f.deps)).toMatchObject({ warnings: [], repeats: null });
    await f.context.invoiceRepository.update({ ...second, reviewState: "approved" });
    expect((await getInvoiceReview(first.id, f.ownerId, f.deps)).repeats).toBe(second.id);
    await f.context.invoiceRepository.update({ ...second });
    await f.context.invoiceRepository.update({ ...first, voidedAt: "2026-11-06T00:00:00.000Z" });
    expect((await getInvoiceReview(second.id, f.ownerId, f.deps)).warnings).toEqual([]);
  });

  it("leaves the person's own approval as it was: a reading left for review is approved by hand without the reader's mark", async () => {
    const { f, settle, approvals } = await world({ autoAccept: "off" });
    const invoice = await settle(reading());
    // The reader's confidence never reaches the person's 0.8 gate: the person confirms the fields first, as before.
    await expect(approveInvoice(invoice.id, f.ownerId, f.deps, { status: "unpaid" })).rejects.toMatchObject({ code: "INVOICE_INVALID_FOR_APPROVAL" });
    expect(await approvals()).toEqual([]);
    // Once the person confirms the details, their approval carries no reader's mark.
    await updateInvoiceDraft({ invoiceId: invoice.id, fields: { supplier: invoice.supplier!, invoiceNumber: invoice.invoiceNumber!, invoiceDate: invoice.invoiceDate!, total: invoice.total!, currencyReference: invoice.currencyReference! } }, f.ownerId, f.deps);
    const approved = await approveInvoice(invoice.id, f.ownerId, f.deps, { status: "unpaid" });
    expect(approved.approvedBy).toBeUndefined();
    expect((await approvals()).map((event) => event.metadata)).toEqual([{ paymentStatus: "unpaid" }]);
  });
});
