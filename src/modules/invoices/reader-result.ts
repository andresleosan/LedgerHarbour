import type { ReadLine } from "../purchases/lines";
import { LOCAL_READ_CONFIDENCE, type InvoiceReading } from "../worker/contract";
import { OCR_FIELD_NAMES, type OcrConfidenceData, type OcrResult } from "./ocr-provider";

/** L10: what the local reader copies is never trusted enough to skip the owner's check (the parser asks for 0.8). */
export { LOCAL_READ_CONFIDENCE };

/**
 * LH-082: the local reader's answer for an invoice as the app's OCR result: every field it found at 0.79, a missing field
 * or one with a warning at 0. The answer only arrives through the queue (invoice-reading.ts settles it); there is no
 * reading that waits for the reader inside a request, so an invoice is never created twice for one paper.
 */
export function ocrResultFromReading(reading: InvoiceReading): OcrResult {
  const warned = new Set(reading.warnings.map((warning) => warning.field));
  const fields = { ...reading.fields, expenseCategoryReference: null, notes: null };
  const confidence = Object.fromEntries(
    OCR_FIELD_NAMES.map((field) => [field, fields[field] !== null && !warned.has(field) ? LOCAL_READ_CONFIDENCE : 0]),
  ) as OcrConfidenceData;
  const lines: ReadLine[] = reading.lines.map((line) => ({
    description: line.description, quantity: line.quantity, net: line.net, gst: line.gst, confidence: LOCAL_READ_CONFIDENCE,
  }));
  const gst = reading.supplierGstNumber?.trim() || null;
  return {
    fields,
    confidence,
    lines,
    ...(gst ? { supplierGstNumber: { value: gst, confidence: warned.has("supplierGstNumber") ? 0 : LOCAL_READ_CONFIDENCE } } : {}),
    warnings: reading.warnings.map(({ field, code }) => ({ field, code })),
    ...(reading.paper ? { paper: { kind: reading.paper.kind, payment: reading.paper.payment } } : {}),
  };
}
