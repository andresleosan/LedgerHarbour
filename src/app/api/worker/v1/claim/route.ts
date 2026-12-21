import { claimRequestSchema, claimResponseSchema, LEASE_MS, WORKER_CONTRACT_VERSION, type ClaimedJob } from "../../../../../modules/worker/contract";
import { logWorkerRoute, readWorkerBody, workerError, workerGate, workerJson } from "../../../../../modules/worker/auth";
import { persistenceInputSources, rememberClaim, workerInputType } from "../../../../../modules/worker/input";
import type { WorkerJob } from "../../../../../modules/worker/queue";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";

const MAX_BODY_BYTES = 16 * 1024;

/** What the reader is told about a job; null when the job cannot be handed over as it stands. */
async function handOver(job: WorkerJob): Promise<ClaimedJob | null> {
  const base = { id: job.id, attempt: job.attempts, leaseMs: LEASE_MS };
  const candidate = job.kind === "line_proposal"
    ? { ...base, kind: job.kind, input: job.payload }
    : { ...base, kind: job.kind, input: { mimeType: await workerInputType(job, persistenceInputSources(getPersistenceContext())) } };
  const parsed = claimResponseSchema.safeParse({ job: candidate });
  return parsed.success ? parsed.data.job : null;
}

/** LH-082: the reader takes the next job, waiting up to `waitMs` for one. */
export async function POST(request: Request) {
  const refused = workerGate(request);
  if (refused) return refused;
  const body = await readWorkerBody(request, MAX_BODY_BYTES);
  if (!body.ok) return workerError(body.reason === "too_large" ? "BODY_TOO_LARGE" : "INVALID_REQUEST", body.reason === "too_large" ? 413 : 400);
  const version = (body.value as { contractVersion?: unknown } | null)?.contractVersion;
  if (typeof version === "number" && version !== WORKER_CONTRACT_VERSION) return workerError("CONTRACT_VERSION", 426);
  const parsed = claimRequestSchema.safeParse(body.value);
  if (!parsed.success) return workerError("INVALID_REQUEST", 400);
  const { workerId, kinds, waitMs } = parsed.data;
  const queue = getPersistenceContext().workerQueue;
  try {
    const job = await queue.claim({ workerId, kinds, waitMs });
    if (!job) return workerJson({ job: null });
    let claimed: ClaimedJob | null;
    try {
      claimed = await handOver(job);
    } catch {
      claimed = null;
    }
    if (!claimed) {
      // A job whose input is gone or malformed is not retried: another attempt would find the same.
      await queue.fail(job.id, workerId, "unreadable");
      logWorkerRoute("claim", { jobId: job.id, kind: job.kind, status: 200 });
      return workerJson({ job: null });
    }
    rememberClaim(job);
    logWorkerRoute("claim", { jobId: job.id, kind: job.kind, status: 200 });
    return workerJson({ job: claimed });
  } catch {
    logWorkerRoute("claim", { status: 500 });
    return workerError("INTERNAL", 500);
  }
}
