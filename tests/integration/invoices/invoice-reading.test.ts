import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDocument, createDocumentRepository } from "../../../src/modules/documents/document-service";
import type { StorageAdapter } from "../../../src/modules/documents/storage-adapter";
import {
  cancelInvoiceReading,
  failureFromSummary,
  getInvoiceReading,
  INVOICE_READ_TIMEOUT_DEFAULT_SECONDS,
  invoiceFailureOf,
  invoiceReadTimeoutMs,
  listInvoiceReadings,
  settleInvoiceReading,
  startInvoiceReading,
  type InvoiceReadingDependencies,
} from "../../../src/modules/invoices/invoice-reading";
import { createInvoiceRepository, type InMemoryInvoiceRepository } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import { createJobRepository, createJobService, type InMemoryJobRepository } from "../../../src/modules/jobs/job-service";
import { createInMemoryOnboardingRepository, type MemoryOnboardingRepository } from "../../../src/modules/tenancy/business-service";
import type { UserId } from "../../../src/modules/tenancy/types";
import type { InvoiceReading } from "../../../src/modules/worker/contract";
import { createMemoryWorkerJobStore, createWorkerQueue, type WorkerQueue } from "../../../src/modules/worker/queue";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

// LH-082: an invoice read by the local reader while nobody waits on the request. Invented papers and values only.
const user = (value: string) => value as UserId;
const workerId = "pc-test";

class MemoryStorage implements StorageAdapter {
  readonly values = new Map<string, Uint8Array>();
  async put(input: { objectKey: string; data: Uint8Array }) {
    this.values.set(input.objectKey, input.data.slice());
    return { objectKey: input.objectKey, sizeBytes: input.data.byteLength };
  }
  async get(objectKey: string) {
    const data = this.values.get(objectKey);
    if (!data) throw new Error("missing object");
    return new ReadableStream({ start(controller) { controller.enqueue(data.slice()); controller.close(); } });
  }
}

const reading: InvoiceReading = {
  fields: {
    supplier: "Invented Harbour Supplies", invoiceNumber: "INV-1001", invoiceDate: "2026-11-04", dueDate: "2026-12-04",
    subtotal: "100.00", taxAmount: "5.00", total: "105.00", currencyReference: "GBP",
  },
  supplierGstNumber: null,
  lines: [],
  textLayer: true,
  warnings: [{ field: "dueDate", code: "not_in_document" }],
};

/** No basic reader on this imaginary machine unless a test says otherwise. */
const noBasicReader = async () => false;

describe("LH-082 invoice reading through the local reader's queue", () => {
  const previous = { OCR_PROVIDER: process.env.OCR_PROVIDER, INVOICE_READ_TIMEOUT_SECONDS: process.env.INVOICE_READ_TIMEOUT_SECONDS };
  let tenancy: MemoryOnboardingRepository;
  let documentRepository: ReturnType<typeof createDocumentRepository>;
  let jobs: InMemoryJobRepository;
  let invoices: InMemoryInvoiceRepository;
  let storage: MemoryStorage;
  let queue: WorkerQueue;
  let clock: number;
  let deps: InvoiceReadingDependencies;
  let documentId: DocumentId;

  beforeEach(async () => {
    process.env.OCR_PROVIDER = "worker";
    delete process.env.INVOICE_READ_TIMEOUT_SECONDS;
    tenancy = createInMemoryOnboardingRepository();
    documentRepository = createDocumentRepository();
    jobs = createJobRepository();
    invoices = createInvoiceRepository();
    storage = new MemoryStorage();
    clock = Date.parse("2026-12-21T10:00:00.000Z");
    queue = createWorkerQueue(createMemoryWorkerJobStore(), {
      now: () => new Date(clock),
      onEnd: (job, outcome) => settleInvoiceReading(job, outcome, { tenancyRepository: tenancy, documentRepository, invoices, jobs }),
    });
    deps = { tenancyRepository: tenancy, documentRepository, invoices, jobs, storage, workerQueue: queue };
    const business = await createApprovedBusiness(tenancy, "Reading Books", user("owner"));
    await tenancy.createMembership({ membershipId: "membership-member", userId: user("member"), businessId: business.id, role: "administrator", isActive: true, status: "active" });
    const document = await createDocument(
      { businessId: business.id, upload: { originalFileName: "invented.pdf", originalMimeType: "application/pdf", originalSizeBytes: 4, checksum: "checksum-lh-082", data: new Uint8Array([1, 2, 3, 4]), format: "pdf" } },
      user("member"),
      { tenancyRepository: tenancy, documentRepository, storage },
    );
    documentId = document.id as DocumentId;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  /** The reader says it is there (a claim for proposals only), which makes it "online". */
  const readerOn = () => queue.claim({ workerId, kinds: ["line_proposal"], waitMs: 0 });

  async function start() {
    const job = await createJobService({ tenancyRepository: tenancy, documentRepository, jobs, invoices }).queueOcr(documentId, user("member"));
    const document = (await documentRepository.findById(documentId))!;
    return { job, result: await startInvoiceReading(job, document, deps, { canPrepare: async () => true }) };
  }

  it("reads the timeout from INVOICE_READ_TIMEOUT_SECONDS, a day by default, and maps the reader's failures", () => {
    expect(invoiceReadTimeoutMs({})).toBe(INVOICE_READ_TIMEOUT_DEFAULT_SECONDS * 1000);
    expect(INVOICE_READ_TIMEOUT_DEFAULT_SECONDS).toBe(86_400);
    expect(invoiceReadTimeoutMs({ INVOICE_READ_TIMEOUT_SECONDS: "30" })).toBe(30_000);
    for (const odd of ["0", "5", "abc", "-30", "1.5", "999999"]) expect(invoiceReadTimeoutMs({ INVOICE_READ_TIMEOUT_SECONDS: odd })).toBe(86_400_000);
    expect(invoiceFailureOf("worker_offline")).toBe("reader_offline");
    expect(invoiceFailureOf("expired")).toBe("reader_offline");
    expect(invoiceFailureOf("unreadable")).toBe("unreadable");
    expect(invoiceFailureOf("model_unavailable")).toBe("unavailable");
    expect(failureFromSummary("reader:cancelled")).toBe("cancelled");
    expect(failureFromSummary("OCR processing failed.")).toBeNull();
    expect(failureFromSummary("reader:something-else")).toBeNull();
  });

  it("with the reader on, queues the paper and answers; the reader's answer becomes the invoice with its warnings", async () => {
    await readerOn();
    const { job, result } = await start();
    expect(result).toBe("queued");
    expect(await documentRepository.getStatus(documentId)).toBe("processing");
    expect((await jobs.findById(job.id))?.status).toBe("processing");
    expect(await getInvoiceReading(documentId, user("member"), deps, noBasicReader)).toMatchObject({ state: "queued", readerOnline: true, invoiceId: null, ahead: 0 });
    // Another business's statement being read goes first: the paper hears only how many, nothing of whose.
    await queue.enqueue({ businessId: "business-elsewhere", kind: "statement_read", subjectId: "statement-elsewhere", ttlMs: 60_000 });
    const elsewhere = await queue.claim({ workerId, kinds: ["statement_read"], waitMs: 0 });
    const ahead = await getInvoiceReading(documentId, user("member"), deps, noBasicReader);
    expect(ahead).toMatchObject({ state: "queued", ahead: 1 });
    expect(JSON.stringify(ahead)).not.toContain("elsewhere");
    await queue.fail(elsewhere!.id, workerId, "refused");

    const claimed = await queue.claim({ workerId, kinds: ["invoice_read"], waitMs: 0 });
    expect(claimed).toMatchObject({ kind: "invoice_read", subjectId: documentId });
    expect(await getInvoiceReading(documentId, user("member"), deps, noBasicReader)).toMatchObject({ state: "reading" });

    expect(await queue.complete(claimed!.id, workerId, reading)).toBe("ok");
    const view = await getInvoiceReading(documentId, user("member"), deps, noBasicReader);
    expect(view).toMatchObject({ state: "ready", failure: null });
    const invoice = await invoices.findByDocumentId(documentId);
    expect(view.invoiceId).toBe(invoice?.id);
    expect(invoice).toMatchObject({ supplier: "Invented Harbour Supplies", total: "105.00", readerWarnings: [{ field: "dueDate", code: "not_in_document" }] });
    expect(invoice?.confidenceData.dueDate).toBe(0);
    expect(invoice?.confidenceData.total).toBe(0.79);
    expect(await documentRepository.getStatus(documentId)).toBe("needs_review");
    expect((await jobs.findById(job.id))?.status).toBe("completed");
  });

  it("with the reader off, the paper is read now by the basic reader, as before", async () => {
    const { job, result } = await start();
    expect(result).toBe("now");
    expect(await queue.activeFor("invoice_read", documentId)).toBeNull();
    expect((await jobs.findById(job.id))?.status).toBe("queued");
  });

  it("waits for a reader heard in the last day, and offers the basic one meanwhile; after a day of silence it is read now (LH-082)", async () => {
    await readerOn();
    clock += 23 * 3_600_000;
    expect((await start()).result).toBe("queued");
    expect(await getInvoiceReading(documentId, user("member"), deps, async () => true)).toMatchObject({ state: "queued", readerOnline: false, basicReader: true });
    await cancelInvoiceReading(documentId, user("member"), deps, noBasicReader);
    clock += 3_600_000;
    expect((await start()).result).toBe("now");
  });

  it("a paper the app was writing when it stopped is written by the next answer (LH-082)", async () => {
    await readerOn();
    const { job } = await start();
    const first = await queue.claim({ workerId, kinds: ["invoice_read"], waitMs: 0 });
    // It left the owner's hands and the app stopped there: no invoice, the OCR job still going.
    await documentRepository.setStatus(documentId, "needs_review");
    clock += 121_000;
    await queue.sweep();
    const second = await queue.claim({ workerId, kinds: ["invoice_read"], waitMs: 0 });
    expect(second).toMatchObject({ id: first!.id, attempts: 2 });
    expect(await queue.complete(second!.id, workerId, reading)).toBe("ok");
    expect(await getInvoiceReading(documentId, user("member"), deps, noBasicReader)).toMatchObject({ state: "ready" });
    expect((await jobs.findById(job.id))?.status).toBe("completed");
  });

  it("and with nobody reading it any more it can be tried again (LH-082)", async () => {
    await readerOn();
    const { job } = await start();
    await queue.cancel("invoice_read", documentId);
    await documentRepository.setStatus(documentId, "needs_review");
    await jobs.update({ ...(await jobs.findById(job.id))!, updatedAt: "2020-01-01T00:00:00.000Z" });
    expect(await getInvoiceReading(documentId, user("member"), deps, noBasicReader)).toMatchObject({ state: "failed", failure: "lost", canRetry: true });
  });

  it("with another OCR_PROVIDER nothing goes to the queue, even with the reader on", async () => {
    process.env.OCR_PROVIDER = "local-tesseract";
    await readerOn();
    expect((await start()).result).toBe("now");
    expect(await queue.activeFor("invoice_read", documentId)).toBeNull();
  });

  it("a paper that waits past its time fails as 'reader off', clean, and can be tried again", async () => {
    process.env.INVOICE_READ_TIMEOUT_SECONDS = "60";
    await readerOn();
    const { job } = await start();
    clock += 61_000;
    const view = await getInvoiceReading(documentId, user("member"), deps, async () => true);
    expect(view).toMatchObject({ state: "failed", failure: "reader_offline", canRetry: true, basicReader: true });
    expect(await queue.activeFor("invoice_read", documentId)).toBeNull();
    expect(await documentRepository.getStatus(documentId)).toBe("failed");
    expect(await jobs.findById(job.id)).toMatchObject({ status: "failed", retryCount: 0, errorSummary: "reader:reader_offline" });
  });

  it("a paper the reader cannot make out fails with that reason", async () => {
    await readerOn();
    await start();
    const claimed = await queue.claim({ workerId, kinds: ["invoice_read"], waitMs: 0 });
    expect(await queue.fail(claimed!.id, workerId, "unreadable")).toBe("ok");
    expect(await getInvoiceReading(documentId, user("member"), deps, noBasicReader)).toMatchObject({ state: "failed", failure: "unreadable", basicReader: false });
  });

  it("discarding a paper while it is read cancels the job, and an answer arriving later brings nothing back", async () => {
    await readerOn();
    const { job } = await start();
    const claimed = await queue.claim({ workerId, kinds: ["invoice_read"], waitMs: 0 });
    const view = await cancelInvoiceReading(documentId, user("member"), deps, noBasicReader);
    expect(view).toMatchObject({ state: "failed", failure: "cancelled" });
    expect(await queue.complete(claimed!.id, workerId, reading)).toBe("lease_lost");
    expect(await invoices.findByDocumentId(documentId)).toBeNull();
    expect(await documentRepository.getStatus(documentId)).toBe("failed");
    // Stopping it does not spend one of the three readings.
    expect((await jobs.findById(job.id))?.retryCount).toBe(0);
    // Even a settle that slipped through finds the paper no longer being read.
    await settleInvoiceReading(claimed!, { ok: true, output: reading }, { tenancyRepository: tenancy, documentRepository, invoices, jobs });
    expect(await invoices.findByDocumentId(documentId)).toBeNull();
    // Nothing left to stop.
    await expect(cancelInvoiceReading(documentId, user("member"), deps, noBasicReader)).rejects.toMatchObject({ code: "READING_NOT_CANCELLABLE" });
  });

  it("the owner cannot stop a paper whose answer is already being written, so it never comes back from the dead (review M5)", async () => {
    await readerOn();
    const { job } = await start();
    const claimed = await queue.claim({ workerId, kinds: ["invoice_read"], waitMs: 0 });
    // The owner presses «stop» while the invoice is being created from the answer.
    let stopped: unknown = null;
    const create = invoices.create.bind(invoices);
    invoices.create = async (invoice) => {
      stopped = await cancelInvoiceReading(documentId, user("member"), deps, noBasicReader).catch((error: unknown) => error);
      return create(invoice);
    };
    expect(await queue.complete(claimed!.id, workerId, reading)).toBe("ok");
    expect(stopped).toMatchObject({ code: "READING_NOT_CANCELLABLE" });
    expect(await invoices.findByDocumentId(documentId)).not.toBeNull();
    expect(await documentRepository.getStatus(documentId)).toBe("needs_review");
    expect((await jobs.findById(job.id))?.status).toBe("completed");
  });

  it("a paper stopped just before its answer is written stays stopped, with no invoice (review M5)", async () => {
    await readerOn();
    const { job } = await start();
    const claimed = await queue.claim({ workerId, kinds: ["invoice_read"], waitMs: 0 });
    // The owner's stop lands after the settle has looked at the paper and before it writes anything.
    const findJob = jobs.findByDocumentId.bind(jobs);
    let once = true;
    jobs.findByDocumentId = async (id) => {
      if (once) {
        once = false;
        await cancelInvoiceReading(documentId, user("member"), deps, noBasicReader);
      }
      return findJob(id);
    };
    expect(await queue.complete(claimed!.id, workerId, reading)).toBe("ok");
    expect(await invoices.findByDocumentId(documentId)).toBeNull();
    expect(await documentRepository.getStatus(documentId)).toBe("failed");
    expect(await jobs.findById(job.id)).toMatchObject({ status: "failed", errorSummary: "reader:cancelled" });
  });

  it("a photo that cannot reach the reader here fails at once, saying why, without spending a reading", async () => {
    await readerOn();
    const job = await createJobService({ tenancyRepository: tenancy, documentRepository, jobs, invoices }).queueOcr(documentId, user("member"));
    const document = (await documentRepository.findById(documentId))!;
    const photo = { ...document, originalMimeType: "image/heic" };
    storage.values.set(document.privateObjectKey, new Uint8Array([1, 2, 3]));
    expect(await startInvoiceReading(job, photo, deps, { canPrepare: async () => false })).toBe("photo_needs_converter");
    expect(await queue.activeFor("invoice_read", documentId)).toBeNull();
    expect(await jobs.findById(job.id)).toMatchObject({ status: "failed", retryCount: 0, errorSummary: "reader:photo_needs_converter" });
  });

  it("follows a whole batch with one question, the same as each paper alone (LH-082)", async () => {
    await readerOn();
    const businessId = (await documentRepository.findById(documentId))!.businessId;
    const others: string[] = [];
    for (const [index, documentType] of ([undefined, undefined, "loan"] as const).entries()) {
      others.push((await documentRepository.create({
        id: `paper-${index}`, businessId, uploaderId: user("member"), privateObjectKey: `private/paper-${index}`, originalFileName: "invented.pdf", originalMimeType: "application/pdf",
        originalSizeBytes: 4, checksum: `checksum-paper-${index}`, status: "uploaded", ...(documentType ? { documentType, documentYear: 2026 } : {}), createdAt: "2026-12-21T10:00:00.000Z",
      })).id);
    }
    const ask = (ids: string[], who = "member") => listInvoiceReadings(businessId, ids, user(who), deps, noBasicReader);
    await start();
    const queued = await ask([others[1], documentId, others[2], "unknown"]);
    expect(queued.readings.map(({ documentId: id, state }) => [id, state])).toEqual([[others[1], "idle"], [documentId, "queued"]]);
    expect(queued).toMatchObject({ missing: [others[2], "unknown"], pollAfterMs: 10_000 });
    for (const { documentId: id, ...view } of queued.readings) expect(view).toEqual(await getInvoiceReading(id, user("member"), deps, noBasicReader));
    const job = await queue.claim({ workerId, kinds: ["invoice_read"], waitMs: 0 });
    expect(await ask([documentId])).toMatchObject({ readings: [{ state: "reading" }], pollAfterMs: 3_000 });
    await queue.complete(job!.id, workerId, reading);
    expect(await ask([documentId])).toMatchObject({ readings: [{ state: "ready" }], missing: [], pollAfterMs: null });
    await expect(ask([documentId], "outsider")).rejects.toMatchObject({ code: "BUSINESS_ACCESS_DENIED" });
  });

  it("someone outside the business cannot see or stop the reading", async () => {
    await readerOn();
    await start();
    await expect(getInvoiceReading(documentId, user("stranger"), deps, noBasicReader)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND" });
    await expect(cancelInvoiceReading(documentId, user("stranger"), deps, noBasicReader)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND" });
    await expect(getInvoiceReading("no-such-document", user("member"), deps, noBasicReader)).rejects.toMatchObject({ code: "DOCUMENT_NOT_FOUND" });
  });
});
