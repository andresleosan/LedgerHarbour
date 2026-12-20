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
  WORKER_MAX_PAGES = 20;
export type WorkerJobKind = (typeof WORKER_JOB_KINDS)[number];
export type WorkerFailure = (typeof WORKER_FAILURES)[number];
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
});
export const lineProposalOutputSchema = z.strictObject({
  optionId: z.string(),
  reason: z.string().trim().min(1).max(300),
  ruleText: z.string().max(200),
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
export function outputSchemaFor(kind: WorkerJobKind): z.ZodType {
  return {
    invoice_read: invoiceReadingSchema,
    line_proposal: lineProposalOutputSchema,
    statement_read: statementReadingSchema,
  }[kind];
}
export type LineProposalInput = z.infer<typeof lineProposalInputSchema>;
export type LineProposalOutput = z.infer<typeof lineProposalOutputSchema>;
export type StatementReadingOutput = z.infer<typeof statementReadingSchema>;
export type InvoiceReading = z.infer<typeof invoiceReadingSchema>;
export type ClaimRequest = z.infer<typeof claimRequestSchema>;
export type ClaimedJob = z.infer<typeof claimedJobSchema>;
export type ClaimResponse = z.infer<typeof claimResponseSchema>;
export type HeartbeatRequest = z.infer<typeof heartbeatRequestSchema>;
export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>;
export type ResultRequest = z.infer<typeof resultRequestSchema>;
