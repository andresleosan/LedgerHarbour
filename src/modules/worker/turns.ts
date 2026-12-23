import { claimRank } from "./auto-proposal";
import { WORKER_JOB_KINDS, type WorkerJobKind } from "./contract";

/**
 * LH-082: whose turn it is. The one order of the queue, for both stores and for «how many go before mine»:
 * by rank (claimRank), and inside a rank the businesses take turns, so somebody's one paper never waits behind the forty of
 * somebody else. Between businesses on the same turn, the one served longest ago goes first; then age.
 */
export interface QueuedTurn {
  id: string;
  businessId: string;
  kind: WorkerJobKind;
  subjectId: string;
  createdAt: string;
}

/** A statement that has waited this long goes with the invoices: a steady trickle of them would hold it back for a day. */
export const STATEMENT_PATIENCE_MS = 30 * 60_000;
/** Who was served within this time counts for the turns; longer ago, everybody starts even. */
export const SERVED_WINDOW_MS = 60 * 60_000;

function rankAt(job: QueuedTurn, now: number): number {
  const patient = job.kind === "statement_read" && now - Date.parse(job.createdAt) >= STATEMENT_PATIENCE_MS;
  return claimRank(patient ? { ...job, kind: "invoice_read" } : job, WORKER_JOB_KINDS);
}

/** The queued jobs in the order the reader takes them. `served`: when each business last had a job taken, in milliseconds. */
export function inClaimOrder<Job extends QueuedTurn>(jobs: readonly Job[], served: ReadonlyMap<string, number>, now: Date): Job[] {
  const turns = new Map<string, number>();
  const last = (job: Job) => served.get(job.businessId) ?? 0;
  return jobs
    .map((job) => ({ job, rank: rankAt(job, now.getTime()), at: Date.parse(job.createdAt) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at || a.job.id.localeCompare(b.job.id))
    .map((entry) => {
      const line = `${entry.rank}:${entry.job.businessId}`;
      const turn = turns.get(line) ?? 0;
      turns.set(line, turn + 1);
      return { ...entry, turn };
    })
    .sort((a, b) => a.rank - b.rank || a.turn - b.turn || last(a.job) - last(b.job) || a.at - b.at || a.job.id.localeCompare(b.job.id))
    .map(({ job }) => job);
}
