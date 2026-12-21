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
export const INVOICE_WARNING_CODES = [
  "not_in_document",
  "sum_mismatch",
  "readers_disagree",
  "too_many_lines",
] as const;
export const STATEMENT_WARNING_CODES = [
  "not_in_document",
  "balance_mismatch",
  "readers_disagree",
] as const;
export type WorkerJobKind = (typeof WORKER_JOB_KINDS)[number];
export type WorkerFailure = (typeof WORKER_FAILURES)[number];
export type PrivacyMode = (typeof PRIVACY_MODES)[number];
export type ProposalSource = (typeof PROPOSAL_SOURCES)[number];
export type InvoiceWarningCode = (typeof INVOICE_WARNING_CODES)[number];
export type StatementWarningCode = (typeof STATEMENT_WARNING_CODES)[number];
const text = z.string().max(500);
export const lineProposalInputSchema = z.strictObject({
  line: z.strictObject({
    date: z.iso.date(),
    description: text,
    amountPence: z.int(),
  }),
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
  privateNames: z.array(z.string().min(2).max(120)).max(50).optional(),
  scope: z
    .string()
    .regex(/^[a-f0-9]{16,64}$/)
    .optional(),
});
export const lineProposalOutputSchema = z.strictObject({
  optionId: z.string(),
  reason: z.string().trim().min(1).max(300),
  ruleText: z.string().max(200),
  source: z.enum(PROPOSAL_SOURCES),
  externalPending: z.boolean(),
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
});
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
});
export const claimRequestSchema = z.strictObject({
  contractVersion: z.int(),
  workerId: z.string().regex(/^[a-z0-9-]{3,40}$/),
  kinds: z.array(z.enum(WORKER_JOB_KINDS)).min(1).max(3),
  waitMs: z.int().min(0).max(CLAIM_WAIT_MAX_MS),
});
const leaseMs = z.int().positive();
const base = { id: z.string().min(1), attempt: z.int().min(1).max(3), leaseMs };
const file = z.strictObject({
  mimeType: z.enum(["application/pdf", "image/jpeg"]),
});
export const claimedJobSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...base,
    kind: z.literal("line_proposal"),
    input: lineProposalInputSchema,
  }),
  z.strictObject({ ...base, kind: z.literal("invoice_read"), input: file }),
  z.strictObject({ ...base, kind: z.literal("statement_read"), input: file }),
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
export type LineProposalOutput = z.infer<typeof lineProposalOutputSchema>;
export type StatementReadingOutput = z.infer<typeof statementReadingSchema>;
export type InvoiceReading = z.infer<typeof invoiceReadingSchema>;
export type InvoiceWarning = InvoiceReading["warnings"][number];
export type StatementWarning = StatementReadingOutput["warnings"][number];
export type ClaimRequest = z.infer<typeof claimRequestSchema>;
export type ClaimedJob = z.infer<typeof claimedJobSchema>;
export type ClaimResponse = z.infer<typeof claimResponseSchema>;
export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>;
export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>;
export type ResultRequest = z.infer<typeof resultRequestSchema>;
