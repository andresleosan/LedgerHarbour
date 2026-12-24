import { claimRequestSchema, claimResponseSchema, LEASE_MS, OPTIONAL_OUTPUT_FIELDS, OPTIONAL_WARNING_CODES, READER_ACCEPTS_HEADER, WORKER_CONTRACT_VERSION, type ClaimedJob, type ReaderFeature } from "../../../../../modules/worker/contract";
import { logWorkerRoute, readWorkerBody, workerError, workerGate, workerJson } from "../../../../../modules/worker/auth";
import { proposalInputOf } from "../../../../../modules/worker/auto-proposal";
import { persistenceInputSources, workerInputType } from "../../../../../modules/worker/input";
import type { WorkerJob } from "../../../../../modules/worker/queue";
import { documentPrivacy, readerFeatures, withCurrentPrivacy } from "../../../../../modules/worker/privacy";
import { businessPrivateNames, privateNameSources } from "../../../../../modules/worker/private-names";
import { getPersistenceContext } from "../../../../../modules/persistence/repository-factory";

const MAX_BODY_BYTES = 16 * 1024;

/** The answer to a claim, with or without a job: it also says which optional output fields and warning codes this app accepts. */
const claimAnswer = (job: ClaimedJob | null) => workerJson({ job }, 200, { [READER_ACCEPTS_HEADER]: [...OPTIONAL_OUTPUT_FIELDS, ...OPTIONAL_WARNING_CODES].join(",") });

/** What the reader is told about a job; null when the job cannot be handed over as it stands. */
async function handOver(job: WorkerJob, features: ReadonlySet<ReaderFeature>): Promise<ClaimedJob | null> {
  const base = { id: job.id, attempt: job.attempts, leaseMs: LEASE_MS };
  const persistence = getPersistenceContext();
  const candidate = job.kind === "line_proposal"
    // An automatic proposal keeps the app's own notes beside the input; the reader gets the input only.
    // Its privacy is the business's now, not the one it was queued with up to a day ago.
    ? { ...base, kind: job.kind, input: await withCurrentPrivacy(job.businessId, proposalInputOf(job), persistence.profileRepository) }
    : {
      ...base,
      kind: job.kind,
      input: {
        mimeType: await workerInputType(job, persistenceInputSources(persistence)),
        ...await documentPrivacy(job.businessId, features, persistence.profileRepository, (id) => businessPrivateNames(id, privateNameSources(persistence), { strict: true })),
      },
    };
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
    if (!job) return claimAnswer(null);
    let claimed: ClaimedJob | null;
    try {
      claimed = await handOver(job, readerFeatures(request.headers));
    } catch {
      claimed = null;
    }
    if (!claimed) {
      // A job whose input is gone or malformed is not retried: another attempt would find the same.
      await queue.fail(job.id, workerId, "unreadable");
      logWorkerRoute("claim", { jobId: job.id, kind: job.kind, status: 200 });
      return claimAnswer(null);
    }
    logWorkerRoute("claim", { jobId: job.id, kind: job.kind, status: 200 });
    return claimAnswer(claimed);
  } catch {
    logWorkerRoute("claim", { status: 500 });
    return workerError("INTERNAL", 500);
  }
}
