import { describe, expect, it } from "vitest";

import { parseInvoice } from "../../../src/modules/invoices/invoice-parser";
import { LocalOcrProvider } from "../../../src/modules/invoices/local-ocr-provider";
import { createOcrProvider } from "../../../src/modules/invoices/ocr-provider-factory";
import { readerChoices } from "../../../src/modules/invoices/reader-choices";
import { LOCAL_READ_CONFIDENCE, ocrResultFromReading } from "../../../src/modules/invoices/reader-result";
import type { InvoiceReading } from "../../../src/modules/worker/contract";

// LH-082: the local reader's answer for an invoice, as the app's OCR result. Supplier and amounts are invented.
const reading = (): InvoiceReading => ({
  fields: { supplier: "Harbour Paints Ltd", invoiceNumber: "HP-1042", invoiceDate: "2026-11-18", dueDate: null, subtotal: "100.00", taxAmount: "5.00", total: "105.00", currencyReference: "GBP" },
  supplierGstNumber: "0123456",
  lines: [{ description: "White paint 10L", quantity: 2, net: "100.00", gst: "5.00" }],
  textLayer: true,
  warnings: [],
});

describe("the local reader's invoice answer", () => {
  it("maps the reader's answer with confidence 0.79 and 0 for missing fields", () => {
    const result = ocrResultFromReading(reading());
    expect(result.fields).toEqual({ ...reading().fields, expenseCategoryReference: null, notes: null });
    expect(result.confidence).toEqual({
      supplier: 0.79, invoiceNumber: 0.79, invoiceDate: 0.79, dueDate: 0, subtotal: 0.79, taxAmount: 0.79, total: 0.79, currencyReference: 0.79, expenseCategoryReference: 0, notes: 0,
    });
    expect(LOCAL_READ_CONFIDENCE).toBe(0.79);
    expect(result.warnings).toEqual([]);
  });

  it("every draft read locally still needs a human check", () => {
    expect(parseInvoice(ocrResultFromReading(reading()), "ocr").reviewState).toBe("needs_review");
  });

  it("keeps the lines and the gst number", () => {
    const result = ocrResultFromReading(reading());
    expect(result.lines).toEqual([{ description: "White paint 10L", quantity: 2, net: "100.00", gst: "5.00", confidence: 0.79 }]);
    expect(result.supplierGstNumber).toEqual({ value: "0123456", confidence: 0.79 });
  });

  it("keeps the reader's warnings and puts every warned field at confidence 0", () => {
    const result = ocrResultFromReading({ ...reading(), warnings: [{ field: "total", code: "sum_mismatch" }, { field: "lines", code: "too_many_lines" }] });
    expect(result.warnings).toEqual([{ field: "total", code: "sum_mismatch" }, { field: "lines", code: "too_many_lines" }]);
    expect(result.confidence.total).toBe(0);
    expect(result.confidence.subtotal).toBe(0.79);
  });

  it("offers the values two readers did not agree on as the field stores them, and drops a doubt that was only the way of writing it", () => {
    const by = (value: string, reader: number) => ({ value, readers: [reader] });
    const crossCheck = { readers: ["model-a", "model-b"], complete: true, choices: [
      { field: "total", values: [by("£1,205.6", 0), by("1260.00", 1)] },
      { field: "invoiceDate", values: [by("01/08/2026", 0), by("1/8/2026", 1)] },
      { field: "dueDate", values: [by("31/02/2026", 0), by("", 1)] },
      { field: "currencyReference", values: [by("£", 0), by("EUR", 1)] },
    ] };
    expect(readerChoices(crossCheck)).toEqual([
      { field: "total", options: [{ value: "1205.60", readable: true }, { value: "1260.00", readable: true }] },
      { field: "dueDate", options: [{ value: "31/02/2026", readable: false }, { value: "", readable: true }] },
      { field: "currencyReference", options: [{ value: "GBP", readable: true }, { value: "EUR", readable: true }] },
    ]);
    const result = ocrResultFromReading({ ...reading(), crossCheck, warnings: [{ field: "total", code: "readers_disagree" }, { field: "invoiceDate", code: "readers_disagree" }] });
    expect(result.warnings).toEqual(["total", "dueDate", "currencyReference"].map((field) => ({ field, code: "readers_disagree" })));
    expect(result.confidence).toMatchObject({ total: 0, invoiceDate: 0.79, currencyReference: 0 });
  });

  it("with OCR_PROVIDER=worker a reading inside the request is the basic reader: nothing waits on the queue there", () => {
    // Review B6: the old provider queued the paper and waited for it in the request, while the queue's own end created
    // the invoice too. The only way to the local reader now is the queue (invoice-reading.ts).
    expect(createOcrProvider({ NODE_ENV: "test", OCR_PROVIDER: "worker" })).toBeInstanceOf(LocalOcrProvider);
  });
});
