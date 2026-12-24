import type { ReadLine } from "../purchases/lines";
import type { CrossCheck, InvoicePaper, InvoiceWarning } from "../worker/contract";

export const OCR_FIELD_NAMES = [
  "supplier",
  "invoiceNumber",
  "invoiceDate",
  "dueDate",
  "subtotal",
  "taxAmount",
  "total",
  "currencyReference",
  "expenseCategoryReference",
  "notes",
] as const;

export type DocumentId = string & { readonly __brand: "DocumentId" };
export type InvoiceId = string & { readonly __brand: "InvoiceId" };

export type OcrFieldName = (typeof OCR_FIELD_NAMES)[number];

export interface OcrExtractedFields {
  supplier: string | null;
  invoiceNumber: string | null;
  invoiceDate: string | null;
  dueDate: string | null;
  subtotal: string | null;
  taxAmount: string | null;
  total: string | null;
  currencyReference: string | null;
  expenseCategoryReference: string | null;
  notes: string | null;
}

export type OcrConfidenceData = Record<OcrFieldName, number>;

export interface OcrInput {
  documentId: string;
  fileName: string;
  mimeType: string;
  data: Uint8Array;
  /** LH-082: the document's business, for a provider that queues the reading for that business. */
  businessId?: string;
  /** LH-082: epoch ms by which the reading must be done; a provider stops sooner if its own limit comes first. */
  deadlineAt?: number;
}

export interface OcrResult {
  fields: OcrExtractedFields;
  confidence: OcrConfidenceData;
  /** Lines read from the document (AUT-1). Optional: a provider that cannot read lines leaves it out. */
  lines?: ReadLine[];
  /** The supplier's GST number as printed, with its own confidence and the place it was read from. */
  supplierGstNumber?: { value: string | null; confidence: number; place?: { page: number; box?: [number, number, number, number] } };
  /** LH-082: what the local reader found doubtful, by field; the fields named here come with confidence 0. */
  warnings?: InvoiceWarning[];
  /** LH-082: what the local reader saw the paper to be; absent from an older reader and from any other provider. */
  paper?: InvoicePaper;
  /** What the readers that compared the paper did not agree on; absent when only one read it. */
  crossCheck?: CrossCheck;
  /** LH-082: the values could not be proven against the paper's own text, so it did not go in by itself (auto-accept on). */
  unproven?: boolean;
  /** LH-082: no currency was read, but the paper shows one that is not pounds. */
  foreignCurrency?: boolean;
  /** LH-082: the local reader tied the lines, the subtotal, the tax and the total by exact sums, with the discount the paper prints, and left no doubt in them. */
  sumsProven?: boolean;
}

export interface OcrProvider {
  extract(input: OcrInput): Promise<OcrResult>;
}

export class OcrProviderError extends Error {
  readonly name = "OcrProviderError";

  constructor(readonly retryable: boolean) {
    super("OCR provider request failed.");
  }
}
