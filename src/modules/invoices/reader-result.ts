import type { ReadLine } from "../purchases/lines";
import { LOCAL_READ_CONFIDENCE, type InvoiceReading } from "../worker/contract";
import { OCR_FIELD_NAMES, type OcrConfidenceData, type OcrResult } from "./ocr-provider";
import { agreedFields, readerChoices } from "./reader-choices";

/** L10: what the local reader copies is never trusted enough to skip the owner's check (the parser asks for 0.8). */
export { LOCAL_READ_CONFIDENCE };

/** A warning in any of these, or on the whole document, leaves the sums unproven; so does a list of warnings cut at the 50 the contract keeps. */
const SUM_FIELDS = /^(?:lines|subtotal$|taxAmount$|total$|document$)/;

/**
 * LH-082: the local reader's answer for an invoice as the app's OCR result: every field it found at 0.79, a missing field
 * or one with a warning at 0. The answer only arrives through the queue (invoice-reading.ts settles it); there is no
 * reading that waits for the reader inside a request, so an invoice is never created twice for one paper.
 */
export function ocrResultFromReading(reading: InvoiceReading): OcrResult {
  // A value written two ways but read the same is no doubt; one still to choose always is, even if the reader did not warn.
  const agreed = agreedFields(reading.crossCheck);
  const warnings = reading.warnings.filter((warning) => !(warning.code === "readers_disagree" && agreed.has(warning.field)));
  const warned = new Set(warnings.map((warning) => warning.field));
  for (const { field } of readerChoices(reading.crossCheck)) {
    // The contract keeps 50 warnings at most; the choice itself is kept either way.
    if (warnings.length < 50 && !warnings.some((warning) => warning.field === field)) warnings.push({ field, code: "readers_disagree" });
    warned.add(field);
  }
  const fields = { ...reading.fields, expenseCategoryReference: null, notes: null };
  const confidence = Object.fromEntries(
    OCR_FIELD_NAMES.map((field) => [field, fields[field] !== null && !warned.has(field) ? LOCAL_READ_CONFIDENCE : 0]),
  ) as OcrConfidenceData;
  const lines: ReadLine[] = reading.lines.map((line) => ({
    description: line.description, quantity: line.quantity, net: line.net, gst: line.gst, confidence: LOCAL_READ_CONFIDENCE,
  }));
  const gst = reading.supplierGstNumber?.trim() || null;
  const sumsProven = reading.checks?.sums === true && reading.warnings.length < 50 && ![...warned].some((field) => SUM_FIELDS.test(field));
  return {
    fields,
    confidence,
    lines,
    ...(gst ? { supplierGstNumber: { value: gst, confidence: warned.has("supplierGstNumber") ? 0 : LOCAL_READ_CONFIDENCE } } : {}),
    warnings: warnings.map(({ field, code }) => ({ field, code })),
    ...(reading.paper ? { paper: { kind: reading.paper.kind, payment: reading.paper.payment } } : {}),
    ...(reading.crossCheck ? { crossCheck: reading.crossCheck } : {}),
    ...(sumsProven ? { sumsProven } : {}),
  };
}
