import type { ReviewChoice } from "../bank/review";
import type { InvoiceReading, LineProposalInput, LineProposalOutput, WorkerJobKind } from "./contract";
import type { WorkerQueue } from "./queue";

/**
 * LH-082 (AUT-4): a line proposal the app asks for by itself, for a statement line that waits in «Por revisar». Nobody
 * waits for it: when the job ends the line is filed (../bank/auto-classify.ts) or the answer is kept in the job's `result`
 * and shown to the owner as the proposed answer. It is an ordinary `line_proposal` job told apart by its subject, so the
 * queue needs no new column: the subject is this prefix and the movement's id, which also keeps one active job per line.
 */
export const AUTO_PROPOSAL_PREFIX = "auto:";

/** How long an automatic proposal waits for the reader. After that it ends unanswered and the line simply stays to review. */
export const AUTO_PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

/** How long an answer nobody has confirmed is kept; it goes earlier when its line stops waiting. */
export const AUTO_PROPOSAL_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** A line of more than this (£1,000), in or out, always waits for the person: a big payment may be something only they know. */
export const AUTO_CLASSIFY_MAX_PENCE = 100_000;

/**
 * What an automatic job keeps besides the reader's input, never handed to the reader: whose import it was, the line as it
 * stood (its version), and which options are categories (option id → heading id). The reader only ever sees `input`.
 */
export interface AutoProposalPayload {
  input: LineProposalInput;
  auto: {
    movementId: string;
    actorId: string;
    /** The movement's updatedAt when the job was queued: a line changed since then is not touched. */
    updatedAt: string;
    categories: Record<string, string>;
    /** What each option files the line as (option id → choice); absent in a job from before answers were kept. */
    choices?: Record<string, ReviewChoice>;
    /** The answer is only ever shown, never filed: somebody had already touched the line, or it had an invoice to pay. */
    onlyPropose?: boolean;
  };
}

/** The category of an invoice from a supplier the business has not filed before (../invoices/invoice-reading.ts). */
export interface AutoInvoicePayload {
  input: LineProposalInput;
  invoice: {
    invoiceId: string;
    actorId: string;
    updatedAt: string;
    categories: Record<string, string>;
    /** What the doubts are asked of again when the answer arrives; never handed to the reader. */
    reading: InvoiceReading;
    /** The answer is only kept as the invoice's proposed category: the invoice waits for the owner whatever it is. */
    onlyPropose?: boolean;
  };
}

/** The reader's answer for a line, kept until the owner confirms it. Its option is resolved here: the ids mean nothing later. */
export interface KeptProposal {
  movementId: string;
  /** The line's updatedAt when it was asked about: an answer about a line changed since is not shown. */
  updatedAt: string;
  choice: ReviewChoice;
  reason: string;
  locale: LineProposalInput["locale"];
  ruleText: string;
  source: LineProposalOutput["source"];
  agreement: NonNullable<LineProposalOutput["agreement"]>;
}

export function autoProposalSubject(movementId: string): string {
  return `${AUTO_PROPOSAL_PREFIX}${movementId}`;
}

/** The lines of a business the reader is still classifying by itself; none when the queue cannot say. */
export async function linesBeingClassified(queue: Pick<WorkerQueue, "activeSubjects"> | null | undefined, businessId: string): Promise<ReadonlySet<string>> {
  const subjects = queue ? await queue.activeSubjects("line_proposal", businessId).catch(() => []) : [];
  return new Set(subjects.filter((subject) => subject.startsWith(AUTO_PROPOSAL_PREFIX)).map((subject) => subject.slice(AUTO_PROPOSAL_PREFIX.length)));
}

const INVOICE_SUBJECT = `${AUTO_PROPOSAL_PREFIX}invoice:`;
export const autoInvoiceSubject = (invoiceId: string): string => `${INVOICE_SUBJECT}${invoiceId}`;
export const isAutoInvoice = (job: { kind: WorkerJobKind; subjectId: string }): boolean => job.kind === "line_proposal" && job.subjectId.startsWith(INVOICE_SUBJECT);

export function isAutoProposal(job: { kind: WorkerJobKind; subjectId: string }): boolean {
  return job.kind === "line_proposal" && job.subjectId.startsWith(AUTO_PROPOSAL_PREFIX);
}

/** The payload of an automatic job, when it has the expected shape; null otherwise. */
export function autoProposalPayload(payload: unknown): AutoProposalPayload | null {
  const value = payload as Partial<AutoProposalPayload> | null;
  const auto = value?.auto;
  if (!value || typeof value !== "object" || !value.input || !auto || typeof auto !== "object") return null;
  if (typeof auto.movementId !== "string" || typeof auto.actorId !== "string" || typeof auto.updatedAt !== "string") return null;
  if (!auto.categories || typeof auto.categories !== "object") return null;
  return value as AutoProposalPayload;
}

export function autoInvoicePayload(payload: unknown): AutoInvoicePayload | null {
  const value = payload as Partial<AutoInvoicePayload> | null;
  const invoice = value?.invoice;
  if (!value || typeof value !== "object" || !value.input || !invoice || typeof invoice !== "object") return null;
  if (typeof invoice.invoiceId !== "string" || typeof invoice.actorId !== "string" || typeof invoice.updatedAt !== "string") return null;
  return invoice.categories && typeof invoice.categories === "object" && invoice.reading ? value as AutoInvoicePayload : null;
}

/** What an ended automatic job keeps of its answer for the owner; null when it is no answer to one of its own options. */
export function keptProposalOf(job: { kind: WorkerJobKind; subjectId: string; payload: unknown }, output: unknown): KeptProposal | null {
  const payload = isAutoProposal(job) ? autoProposalPayload(job.payload) : null;
  const answer = output as LineProposalOutput | null;
  if (!payload || !answer) return null;
  const { movementId, updatedAt, categories, choices } = payload.auto;
  const choice = choices && Object.hasOwn(choices, answer.optionId) ? choices[answer.optionId]
    : Object.hasOwn(categories, answer.optionId) ? { kind: "category" as const, headingId: categories[answer.optionId] } : null;
  if (!choice) return null;
  return { movementId, updatedAt, choice, reason: answer.reason, locale: payload.input.locale, ruleText: answer.ruleText, source: answer.source, agreement: answer.agreement ?? "none" };
}

/** What the reader is handed for a line proposal: the payload itself, or an automatic job's `input` only. */
export function proposalInputOf(job: { kind: WorkerJobKind; subjectId: string; payload: unknown }): unknown {
  if (!isAutoProposal(job)) return job.payload;
  if (isAutoInvoice(job)) return autoInvoicePayload(job.payload)?.input ?? null;
  return autoProposalPayload(job.payload)?.input ?? null;
}

/**
 * Claim rank: a person's proposal first, then invoices, then statements, and automatic proposals last, so a batch of
 * imported lines never makes a person's question or a document reading wait behind it. Lower is taken first.
 */
export function claimRank(job: { kind: WorkerJobKind; subjectId: string }, kinds: readonly WorkerJobKind[]): number {
  return isAutoProposal(job) ? kinds.length : kinds.indexOf(job.kind);
}
