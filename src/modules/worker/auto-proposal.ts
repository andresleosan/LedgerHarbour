import type { LineProposalInput, WorkerJobKind } from "./contract";
import type { WorkerQueue } from "./queue";

/**
 * LH-082 (AUT-4): a line proposal the app asks for by itself, for a statement line that has just landed in «Por revisar»
 * of a business with auto-accept on. Nobody waits for it: its answer is settled into the app when the job ends
 * (../bank/auto-classify.ts), like a reading. It is an ordinary `line_proposal` job told apart by its subject, so the
 * queue needs no new column: the subject is this prefix and the movement's id, which also keeps one active job per line.
 */
export const AUTO_PROPOSAL_PREFIX = "auto:";

/** How long an automatic proposal waits for the reader. After that it ends unanswered and the line simply stays to review. */
export const AUTO_PROPOSAL_TTL_MS = 24 * 60 * 60 * 1000;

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
  };
}

export function autoProposalSubject(movementId: string): string {
  return `${AUTO_PROPOSAL_PREFIX}${movementId}`;
}

/** The lines of a business the reader is still classifying by itself; none when the queue cannot say. */
export async function linesBeingClassified(queue: Pick<WorkerQueue, "activeSubjects"> | null | undefined, businessId: string): Promise<ReadonlySet<string>> {
  const subjects = queue ? await queue.activeSubjects("line_proposal", businessId).catch(() => []) : [];
  return new Set(subjects.filter((subject) => subject.startsWith(AUTO_PROPOSAL_PREFIX)).map((subject) => subject.slice(AUTO_PROPOSAL_PREFIX.length)));
}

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

/** What the reader is handed for a line proposal: the payload itself, or an automatic job's `input` only. */
export function proposalInputOf(job: { kind: WorkerJobKind; subjectId: string; payload: unknown }): unknown {
  if (!isAutoProposal(job)) return job.payload;
  return autoProposalPayload(job.payload)?.input ?? null;
}

/**
 * Claim rank: a person's proposal first, then invoices, then statements, and automatic proposals last, so a batch of
 * imported lines never makes a person's question or a document reading wait behind it. Lower is taken first.
 */
export function claimRank(job: { kind: WorkerJobKind; subjectId: string }, kinds: readonly WorkerJobKind[]): number {
  return isAutoProposal(job) ? kinds.length : kinds.indexOf(job.kind);
}
