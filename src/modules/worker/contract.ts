import { z } from "zod";
export const WORKER_CONTRACT_VERSION = 1;
export const WORKER_JOB_KINDS = [
  "line_proposal",
  "invoice_read",
  "statement_read",
] as const;
export const WORKER_FAILURES = [
  "refused",
  "cut_off",
  "invalid_answer",
  "model_unavailable",
  "unreadable",
  "internal",
] as const;
export const LEASE_MS = 120000,
  HEARTBEAT_MS = 30000,
  CLAIM_WAIT_MAX_MS = 25000,
  WORKER_MAX_PAGES = 20,
  ONLINE_WINDOW_MS = 60000,
  MAX_WORKER_ATTEMPTS = 3,
  PROPOSAL_WAIT_MS = 40000,
  INVOICE_WAIT_MS = 30000,
  OCR_TOTAL_BUDGET_MS = 90000,
  STATEMENT_TTL_MS = 86400000,
  LOCAL_READ_CONFIDENCE = 0.79,
  WORKER_MAX_RESULT_BYTES = 4194304;
export const PRIVACY_MODES = ["local", "hybrid"] as const;
export const PROPOSAL_SOURCES = ["table", "local", "external"] as const;
/**
 * How sure the reader is of a proposal, by what agreed with it:
 * table = deterministic concept-table hit; external = the local model and a
 * valid external answer chose the same option; two_pass = no external answer,
 * the local model chose the same non-catch-all option with the options in
 * normal and reversed order; none = anything else.
 */
export const PROPOSAL_AGREEMENTS = ["table", "two_pass", "external", "none"] as const;
export const INVOICE_WARNING_CODES = [
  "not_in_document",
  "sum_mismatch",
  "readers_disagree",
  "too_many_lines",
  /** More than one invoice in the file; only one of them is in the reading. Optional: see OPTIONAL_WARNING_CODES. */
  "several_invoices",
] as const;
/** What an invoice_read paper is, and what the paper itself shows about its payment. "unsure" is never a guess. */
export const PAPER_KINDS = ["invoice", "receipt", "credit_note", "other", "unsure"] as const;
export const PAPER_PAYMENTS = ["paid", "unpaid", "unsure"] as const;
export const STATEMENT_WARNING_CODES = [
  "not_in_document",
  "balance_mismatch",
  "readers_disagree",
] as const;
/**
 * Optional top-level output fields added after readers and apps were already
 * installed. The app names the ones it accepts in this header of every claim
 * answer (a header because older readers refuse an unknown body field), and the
 * reader leaves out of the result any it does not name: an older app would
 * refuse them. A new optional output field needs only its name here.
 */
export const READER_ACCEPTS_HEADER = "X-Reader-Accepts";
export const OPTIONAL_OUTPUT_FIELDS = ["agreement", "checks", "paper", "independentReading", "textEvidence", "crossCheck"] as const;
/**
 * Warning codes added later, announced in the same header. To an app that does not name one, the reader sends in its place
 * "readers_disagree" of the whole document: it also leaves the paper for the person.
 */
export const OPTIONAL_WARNING_CODES = ["several_invoices"] as const satisfies readonly (typeof INVOICE_WARNING_CODES)[number][];
export type OptionalWarningCode = (typeof OPTIONAL_WARNING_CODES)[number];
export type OptionalOutputField = (typeof OPTIONAL_OUTPUT_FIELDS)[number];
/**
 * Optional things this reader can take in a job, named in this header of every
 * claim. The app adds a job's optional input fields only for a reader that names
 * them: an older reader does not send the header and would refuse the fields,
 * and an older app ignores it (it refuses an unknown body field).
 * document_privacy = privacy, scope and privateNames in the input of
 * invoice_read and statement_read.
 */
export const READER_SUPPORTS_HEADER = "X-Reader-Supports";
export const READER_FEATURES = ["document_privacy"] as const;
export type ReaderFeature = (typeof READER_FEATURES)[number];
export type WorkerJobKind = (typeof WORKER_JOB_KINDS)[number];
export type WorkerFailure = (typeof WORKER_FAILURES)[number];
export type PrivacyMode = (typeof PRIVACY_MODES)[number];
export type ProposalSource = (typeof PROPOSAL_SOURCES)[number];
export type ProposalAgreement = (typeof PROPOSAL_AGREEMENTS)[number];
export type InvoiceWarningCode = (typeof INVOICE_WARNING_CODES)[number];
export type StatementWarningCode = (typeof STATEMENT_WARNING_CODES)[number];
const text = z.string().max(500);
/** The most private names a job carries. A proposal's limit stays: installed readers refuse more. */
export const LINE_PRIVATE_NAMES_MAX = 50,
  DOCUMENT_PRIVATE_NAMES_MAX = 500;
const privateName = z.string().min(2).max(120);
const scope = z
  .string()
  .regex(/^[a-f0-9]{16,64}$/)
  .optional();
export const lineProposalInputSchema = z.strictObject({
  line: z.strictObject({
    date: z.iso.date(),
    description: text,
    amountPence: z.int(),
  }),
  /** What the owner says the line is; "" when nobody said anything (an imported line classified on its own). */
  ownerText: text,
  options: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(40),
        kind: z.enum([
          "category",
          "invoice",
          "owner_in",
          "owner_out",
          "loan",
          "transfer",
        ]),
        label: z.string().max(200),
      }),
    )
    .min(1)
    .max(200),
  locale: z.enum(["en", "es"]),
  privacy: z.enum(PRIVACY_MODES),
  privateNames: z.array(privateName).max(LINE_PRIVATE_NAMES_MAX).optional(),
  scope,
});
export const lineProposalOutputSchema = z.strictObject({
  optionId: z.string(),
  reason: z.string().trim().min(1).max(300),
  ruleText: z.string().max(200),
  source: z.enum(PROPOSAL_SOURCES),
  externalPending: z.boolean(),
  /** Optional: an older reader does not send it. */
  agreement: z.enum(PROPOSAL_AGREEMENTS).optional(),
});
export const statementReadingSchema = z.strictObject({
  bankName: text,
  accountNumber: text,
  periodStart: text,
  periodEnd: text,
  openingBalance: text,
  closingBalance: text,
  pages: z
    .array(
      z.strictObject({
        page: z.int().min(1).max(500),
        openingBalance: text,
        closingBalance: text,
        lines: z
          .array(
            z.strictObject({
              date: text,
              description: text,
              amount: text,
              balance: text,
            }),
          )
          .max(500),
      }),
    )
    .max(WORKER_MAX_PAGES),
  warnings: z
    .array(
      z.strictObject({
        page: z.int().min(1).max(WORKER_MAX_PAGES),
        line: z.int().min(0).max(499).nullable(),
        code: z.enum(STATEMENT_WARNING_CODES),
      }),
    )
    .max(200),
  /**
   * Optional: true only when every page has a PDF text layer and the account
   * number, the period, the bank's name and every date, description, amount and
   * balance were taken from that text or found in it; false when any page is an
   * image or any value was not found. An older reader does not send it. It says
   * where the values come from: whether they tie is in `warnings`.
   */
  textEvidence: z.boolean().optional(),
  /**
   * Optional: sent only when the statement has image pages and the reader has
   * another model to check them. true = on every image page all those values
   * were found in the text that model printed, each date in the row of its
   * description and the amounts and balances in the order of the movements, and
   * the pages with a text layer passed the check of `textEvidence`; false =
   * some value was not found, or that model could not read a page.
   */
  independentReading: z.boolean().optional(),
});
/**
 * Two different local models (and, in hybrid mode, the external one) read the same invoice and were compared.
 * readers = their names, in the order they are numbered below; complete = both local models read the whole paper.
 * choices = only the values that stayed in doubt after every test: each field (named as in the warnings, where it also
 * carries "readers_disagree") with the values read, as printed, and who read each ("" = not printed). The value in
 * `fields` or `lines` is the likeliest one; the person decides.
 */
export const crossCheckSchema = z.strictObject({
  readers: z.array(z.string().min(1).max(60)).min(1).max(4),
  complete: z.boolean(),
  choices: z
    .array(
      z.strictObject({
        field: z.string().min(1).max(60),
        values: z
          .array(z.strictObject({ value: z.string().max(300), readers: z.array(z.int().min(0).max(3)).min(1).max(4) }))
          .min(2)
          .max(4),
      }),
    )
    .max(50),
});
export type CrossCheck = z.infer<typeof crossCheckSchema>;
const field = z.string().max(300).nullable();
const short = z.string().max(40).nullable();
export const invoiceReadingSchema = z.strictObject({
  fields: z.strictObject({
    supplier: field,
    invoiceNumber: field,
    invoiceDate: field,
    dueDate: field,
    subtotal: field,
    taxAmount: field,
    total: field,
    currencyReference: field,
  }),
  supplierGstNumber: short,
  lines: z
    .array(
      z.strictObject({
        description: field,
        quantity: z.number().nullable(),
        net: short,
        gst: short,
      }),
    )
    .max(20),
  textLayer: z.boolean(),
  warnings: z
    .array(
      z.strictObject({
        field: z.string().min(1).max(60),
        code: z.enum(INVOICE_WARNING_CODES),
      }),
    )
    .max(50),
  /**
   * Optional: which checks ran over the whole document (an older reader does
   * not send it). evidence = every value checked against the PDF text layer;
   * secondReader = every image page read again and compared; sums = every line,
   * the subtotal, the tax and the total were tied by exact sums. Each says only
   * that the check ran; what it found is in warnings.
   */
  checks: z
    .strictObject({
      evidence: z.boolean(),
      secondReader: z.boolean(),
      sums: z.boolean(),
    })
    .optional(),
  /**
   * Optional: what kind of paper this is (an older reader does not send it).
   * other = a delivery note, quote, order, pro forma or statement of account.
   * payment is only what the paper shows: paid = a card slip, a PAID stamp or
   * nothing left to pay; unpaid = it asks for payment and shows none made.
   * Anything not shown, partly paid or on which two looks differ is "unsure".
   */
  paper: z
    .strictObject({
      kind: z.enum(PAPER_KINDS),
      payment: z.enum(PAPER_PAYMENTS),
    })
    .optional(),
  /**
   * Optional: sent only when the document has image pages and the reader has
   * another model to check them. true = on every image page the names, numbers,
   * dates, amounts and lines were all found in the text that model printed
   * (pages with a text layer are checked against it as always); false = some
   * value was not found, or that model could not read a page. Unlike
   * checks.secondReader (the same model asked twice), it is not one model
   * agreeing with itself.
   */
  independentReading: z.boolean().optional(),
  /** Optional: sent only when a second local model is set up. */
  crossCheck: crossCheckSchema.optional(),
});
export const claimRequestSchema = z.strictObject({
  contractVersion: z.int(),
  workerId: z.string().regex(/^[a-z0-9-]{3,40}$/),
  kinds: z.array(z.enum(WORKER_JOB_KINDS)).min(1).max(3),
  waitMs: z.int().min(0).max(CLAIM_WAIT_MAX_MS),
});
const leaseMs = z.int().positive();
const base = { id: z.string().min(1), attempt: z.int().min(1).max(3), leaseMs };
/**
 * The input of invoice_read and statement_read. Without privacy the document is
 * read locally; the last three travel only to a reader that names
 * "document_privacy" in READER_SUPPORTS_HEADER.
 */
export const documentInputSchema = z.strictObject({
  mimeType: z.enum(["application/pdf", "image/jpeg"]),
  privacy: z.enum(PRIVACY_MODES).optional(),
  scope,
  privateNames: z.array(privateName).max(DOCUMENT_PRIVATE_NAMES_MAX).optional(),
});
export const claimedJobSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...base,
    kind: z.literal("line_proposal"),
    input: lineProposalInputSchema,
  }),
  z.strictObject({
    ...base,
    kind: z.literal("invoice_read"),
    input: documentInputSchema,
  }),
  z.strictObject({
    ...base,
    kind: z.literal("statement_read"),
    input: documentInputSchema,
  }),
]);
export const claimResponseSchema = z.strictObject({
  job: claimedJobSchema.nullable(),
});
const page = z.int().min(1).max(WORKER_MAX_PAGES);
export const heartbeatRequestSchema = z.strictObject({
  progress: z
    .strictObject({ page, pages: page })
    .refine((p) => p.page <= p.pages)
    .optional(),
});
export const heartbeatResponseSchema = z.strictObject({ leaseMs });
export const resultRequestSchema = z.discriminatedUnion("ok", [
  z.strictObject({
    ok: z.literal(true),
    output: z.unknown().refine((value) => value !== undefined),
  }),
  z.strictObject({ ok: z.literal(false), failure: z.enum(WORKER_FAILURES) }),
]);
const fitsResult = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length <=
  WORKER_MAX_RESULT_BYTES;
export function outputSchemaFor(kind: WorkerJobKind): z.ZodType {
  return {
    invoice_read: invoiceReadingSchema,
    line_proposal: lineProposalOutputSchema,
    statement_read: statementReadingSchema.refine(fitsResult),
  }[kind];
}
export type LineProposalInput = z.infer<typeof lineProposalInputSchema>;
export type DocumentInput = z.infer<typeof documentInputSchema>;
export type LineProposalOutput = z.infer<typeof lineProposalOutputSchema>;
export type StatementReadingOutput = z.infer<typeof statementReadingSchema>;
export type InvoiceReading = z.infer<typeof invoiceReadingSchema>;
export type PaperKind = (typeof PAPER_KINDS)[number];
export type PaperPayment = (typeof PAPER_PAYMENTS)[number];
export type InvoicePaper = NonNullable<InvoiceReading["paper"]>;
export type InvoiceWarning = InvoiceReading["warnings"][number];
export type StatementWarning = StatementReadingOutput["warnings"][number];
export type ClaimRequest = z.infer<typeof claimRequestSchema>;
export type ClaimedJob = z.infer<typeof claimedJobSchema>;
export type ClaimResponse = z.infer<typeof claimResponseSchema>;
export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>;
export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>;
export type ResultRequest = z.infer<typeof resultRequestSchema>;
