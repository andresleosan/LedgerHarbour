import { afterEach, describe, expect, it, vi } from "vitest";

import { parseInvoice } from "../../../src/modules/invoices/invoice-parser";
import type { OcrInput, OcrProvider, OcrResult } from "../../../src/modules/invoices/ocr-provider";
import { createOcrProvider, OcrConfigurationError } from "../../../src/modules/invoices/ocr-provider-factory";
import { LOCAL_READ_CONFIDENCE, WorkerOcrProvider } from "../../../src/modules/invoices/worker-ocr-provider";
import { INVOICE_WAIT_MS, OCR_TOTAL_BUDGET_MS, type InvoiceReading } from "../../../src/modules/worker/contract";
import { createMemoryWorkerJobStore, createWorkerQueue } from "../../../src/modules/worker/queue";

// LH-082: invoices read by the local reader, with Tesseract when it is away. Supplier and amounts are invented.
const tesseract: OcrResult = {
  fields: { supplier: "Tesseract Supplier", invoiceNumber: null, invoiceDate: null, dueDate: null, subtotal: null, taxAmount: null, total: null, currencyReference: null, expenseCategoryReference: null, notes: null },
  confidence: { supplier: 0.5, invoiceNumber: 0, invoiceDate: 0, dueDate: 0, subtotal: 0, taxAmount: 0, total: 0, currencyReference: 0, expenseCategoryReference: 0, notes: 0 },
};

class CountingFallback implements OcrProvider {
  readonly calls: OcrInput[] = [];
  async extract(input: OcrInput): Promise<OcrResult> {
    this.calls.push(input);
    return tesseract;
  }
}

const reading = (): InvoiceReading => ({
  fields: { supplier: "Harbour Paints Ltd", invoiceNumber: "HP-1042", invoiceDate: "2026-11-18", dueDate: null, subtotal: "100.00", taxAmount: "5.00", total: "105.00", currencyReference: "GBP" },
  supplierGstNumber: "0123456",
  lines: [{ description: "White paint 10L", quantity: 2, net: "100.00", gst: "5.00" }],
  textLayer: true,
  warnings: [],
});

const input = (overrides: Partial<OcrInput> = {}): OcrInput => ({
  documentId: "document-1", businessId: "business-1", fileName: "invoice.pdf", mimeType: "application/pdf", data: new Uint8Array([1, 2, 3]), ...overrides,
});

function world() {
  const store = createMemoryWorkerJobStore();
  const queue = createWorkerQueue(store);
  const fallback = new CountingFallback();
  const provider = new WorkerOcrProvider(queue, fallback);
  const online = () => queue.claim({ workerId: "pc-1", kinds: ["invoice_read"], waitMs: 0 });
  const take = () => queue.claim({ workerId: "pc-1", kinds: ["invoice_read"], waitMs: 5_000 });
  /** The reader is on, takes the invoice and answers with `output`. */
  const answered = async (output: unknown, overrides: Partial<OcrInput> = {}) => {
    await online();
    const pending = provider.extract(input(overrides));
    const job = (await take())!;
    expect(job).toMatchObject({ kind: "invoice_read", subjectId: "document-1", businessId: "business-1" });
    await queue.complete(job.id, "pc-1", output);
    return pending;
  };
  return { store, queue, fallback, provider, online, take, answered };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("WorkerOcrProvider", () => {
  it("uses tesseract when the reader is offline", async () => {
    const { provider, fallback, queue } = world();
    expect(await provider.extract(input())).toBe(tesseract);
    expect(fallback.calls).toHaveLength(1);
    expect(await queue.activeFor("invoice_read", "document-1")).toBeNull();
  });

  it("uses tesseract without a business or for a file the reader does not take", async () => {
    const { provider, fallback, online, queue } = world();
    await online();
    await provider.extract(input({ businessId: undefined }));
    await provider.extract(input({ mimeType: "image/png" }));
    expect(fallback.calls).toHaveLength(2);
    expect(await queue.activeFor("invoice_read", "document-1")).toBeNull();
  });

  it("uses tesseract when the reader gives nothing in 30 s", async () => {
    const { provider, fallback, online } = world();
    await online();
    vi.useFakeTimers();
    const pending = provider.extract(input());
    await vi.advanceTimersByTimeAsync(INVOICE_WAIT_MS);
    expect(await pending).toBe(tesseract);
    expect(fallback.calls).toHaveLength(1);
  });

  it("the whole reading never takes longer than 90 s", async () => {
    const { queue, fallback, online } = world();
    await online();
    vi.useFakeTimers();
    const startedAt = Date.now();
    // The provider's clock is read once, as the reading starts.
    const provider = new WorkerOcrProvider(queue, fallback, () => startedAt);
    const pending = provider.extract(input());
    await vi.advanceTimersByTimeAsync(INVOICE_WAIT_MS);
    await pending;
    expect(fallback.calls[0].deadlineAt).toBe(startedAt + OCR_TOTAL_BUDGET_MS);
    expect(fallback.calls[0].deadlineAt! - Date.now()).toBeLessThanOrEqual(OCR_TOTAL_BUDGET_MS - INVOICE_WAIT_MS);
  });

  it("uses tesseract when the reader fails", async () => {
    const { provider, fallback, online, take, queue } = world();
    await online();
    const pending = provider.extract(input());
    const job = (await take())!;
    await queue.fail(job.id, "pc-1", "unreadable");
    expect(await pending).toBe(tesseract);
    expect(fallback.calls).toHaveLength(1);
    expect(fallback.calls[0].deadlineAt).toBeGreaterThan(Date.now());
  });

  it("maps the reader's answer with confidence 0.79 and 0 for missing fields", async () => {
    const { answered, fallback } = world();
    const result = await answered(reading());
    expect(fallback.calls).toHaveLength(0);
    expect(result.fields).toEqual({ ...reading().fields, expenseCategoryReference: null, notes: null });
    expect(result.confidence).toEqual({
      supplier: 0.79, invoiceNumber: 0.79, invoiceDate: 0.79, dueDate: 0, subtotal: 0.79, taxAmount: 0.79, total: 0.79, currencyReference: 0.79, expenseCategoryReference: 0, notes: 0,
    });
    expect(LOCAL_READ_CONFIDENCE).toBe(0.79);
    expect(result.warnings).toEqual([]);
  });

  it("every draft read locally still needs a human check", async () => {
    const { answered } = world();
    expect(parseInvoice(await answered(reading()), "ocr").reviewState).toBe("needs_review");
  });

  it("keeps the lines and the gst number", async () => {
    const { answered } = world();
    const result = await answered(reading());
    expect(result.lines).toEqual([{ description: "White paint 10L", quantity: 2, net: "100.00", gst: "5.00", confidence: 0.79 }]);
    expect(result.supplierGstNumber).toEqual({ value: "0123456", confidence: 0.79 });
  });

  it("keeps the reader's warnings and puts every warned field at confidence 0", async () => {
    const { answered } = world();
    const result = await answered({ ...reading(), warnings: [{ field: "total", code: "sum_mismatch" }, { field: "lines", code: "too_many_lines" }] });
    expect(result.warnings).toEqual([{ field: "total", code: "sum_mismatch" }, { field: "lines", code: "too_many_lines" }]);
    expect(result.confidence.total).toBe(0);
    expect(result.confidence.subtotal).toBe(0.79);
  });

  it("is what OCR_PROVIDER=worker gives, and only with a queue", () => {
    const queue = createWorkerQueue(createMemoryWorkerJobStore());
    expect(createOcrProvider({ NODE_ENV: "test", OCR_PROVIDER: "worker", AUTH_MODE: "development" }, queue)).toBeInstanceOf(WorkerOcrProvider);
    expect(() => createOcrProvider({ NODE_ENV: "test", OCR_PROVIDER: "worker" })).toThrow(OcrConfigurationError);
  });
});
