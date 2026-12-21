import { heartbeatRequestSchema, LEASE_MS } from "../../../../../../../modules/worker/contract";
import { claimedKind, forgetClaim } from "../../../../../../../modules/worker/input";
import { isWorkerJobId, logWorkerRoute, readWorkerBody, workerError, workerGate, workerIdOf, workerJson } from "../../../../../../../modules/worker/auth";
import { getPersistenceContext } from "../../../../../../../modules/persistence/repository-factory";

type RouteContext = { params: Promise<{ jobId: string }> };

const MAX_BODY_BYTES = 4 * 1024;

/** LH-082: the reader is still on the job, on this page; the lease is renewed. */
export async function POST(request: Request, context: RouteContext) {
  const refused = workerGate(request);
  if (refused) return refused;
  const { jobId } = await context.params;
  const workerId = workerIdOf(request);
  if (!workerId || !isWorkerJobId(jobId)) return workerError("INVALID_REQUEST", 400);
  const body = await readWorkerBody(request, MAX_BODY_BYTES);
  if (!body.ok) return workerError(body.reason === "too_large" ? "BODY_TOO_LARGE" : "INVALID_REQUEST", body.reason === "too_large" ? 413 : 400);
  const parsed = heartbeatRequestSchema.safeParse(body.value);
  if (!parsed.success) return workerError("INVALID_REQUEST", 400);
  try {
    if (await getPersistenceContext().workerQueue.heartbeat(jobId, workerId, parsed.data.progress)) return workerJson({ leaseMs: LEASE_MS });
    const kind = claimedKind(jobId);
    forgetClaim(jobId);
    logWorkerRoute("heartbeat", { jobId, kind, status: 409 });
    return workerError("LEASE_LOST", 409);
  } catch {
    logWorkerRoute("heartbeat", { jobId, status: 500 });
    return workerError("INTERNAL", 500);
  }
}
