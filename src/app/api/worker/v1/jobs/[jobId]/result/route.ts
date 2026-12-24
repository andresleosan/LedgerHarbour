import { WORKER_MAX_RESULT_BYTES, resultRequestSchema } from "../../../../../../../modules/worker/contract";
import { isWorkerJobId, logWorkerRoute, readWorkerBody, workerError, workerGate, workerIdOf, workerJson } from "../../../../../../../modules/worker/auth";
import { readAnotherInput } from "../../../../../../../modules/worker/input";
import { getPersistenceContext } from "../../../../../../../modules/persistence/repository-factory";

type RouteContext = { params: Promise<{ jobId: string }> };

/** The largest valid output (the contract caps a statement's JSON at WORKER_MAX_RESULT_BYTES) plus its envelope. */
const MAX_RESULT_BYTES = WORKER_MAX_RESULT_BYTES + 64 * 1024;

/**
 * LH-082: the reader delivers what it read, or why it could not. What it sends is untrusted: the queue checks it against the
 * job's schema and the app's settling checks it again. When saving fails the job stays claimed and the reader sends again.
 */
export async function POST(request: Request, context: RouteContext) {
  const refused = workerGate(request);
  if (refused) return refused;
  const { jobId } = await context.params;
  const workerId = workerIdOf(request);
  if (!workerId || !isWorkerJobId(jobId)) return workerError("INVALID_REQUEST", 400);
  const queue = getPersistenceContext().workerQueue;
  // Only for the log line: which kind of job this is, while this worker holds it.
  const kind = (await queue.held(jobId, workerId).catch(() => null))?.kind;
  const body = await readWorkerBody(request, MAX_RESULT_BYTES);
  if (!body.ok) {
    const status = body.reason === "too_large" ? 413 : 400;
    logWorkerRoute("result", { jobId, kind, status });
    return workerError(body.reason === "too_large" ? "BODY_TOO_LARGE" : "INVALID_REQUEST", status);
  }
  const parsed = resultRequestSchema.safeParse(body.value);
  if (!parsed.success) {
    logWorkerRoute("result", { jobId, kind, status: 400 });
    return workerError("INVALID_REQUEST", 400);
  }
  try {
    // A reading of another file is no reading of this one: the job goes back to be read again.
    const mixed = parsed.data.ok && readAnotherInput(jobId, request.headers.get("x-input-sha256"));
    const answer = mixed ? (await queue.fail(jobId, workerId, "invalid_answer") === "ok" ? "invalid_output" : "lease_lost")
      : parsed.data.ok ? await queue.complete(jobId, workerId, parsed.data.output) : await queue.fail(jobId, workerId, parsed.data.failure);
    const status = answer === "ok" ? 200 : answer === "lease_lost" ? 409 : 422;
    logWorkerRoute("result", { jobId, kind, status });
    if (answer === "ok") return workerJson({});
    return workerError(answer === "lease_lost" ? "LEASE_LOST" : "INVALID_OUTPUT", status);
  } catch {
    // Settling threw: the job is still held, so the reader's retry can deliver it again.
    logWorkerRoute("result", { jobId, kind, status: 500 });
    return workerError("INTERNAL", 500);
  }
}
