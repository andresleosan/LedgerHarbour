import { isWorkerJobId, logWorkerRoute, workerError, workerGate, workerIdOf } from "../../../../../../../modules/worker/auth";
import { noteHandedInput, persistenceInputSources, sha256Of, WorkerInputError, workerInput } from "../../../../../../../modules/worker/input";
import { getPersistenceContext } from "../../../../../../../modules/persistence/repository-factory";

type RouteContext = { params: Promise<{ jobId: string }> };

/** LH-082: the file of the job the reader holds: a PDF as stored, a photo as an upright JPEG. */
export async function GET(request: Request, context: RouteContext) {
  const refused = workerGate(request);
  if (refused) return refused;
  const { jobId } = await context.params;
  const workerId = workerIdOf(request);
  if (!workerId || !isWorkerJobId(jobId)) return workerError("INVALID_REQUEST", 400);
  const persistence = getPersistenceContext();
  try {
    const job = await persistence.workerQueue.held(jobId, workerId);
    if (!job) {
      logWorkerRoute("input", { jobId, status: 409 });
      return workerError("LEASE_LOST", 409);
    }
    // A proposal travels inside the claim: it has no file.
    if (job.kind === "line_proposal") {
      logWorkerRoute("input", { jobId, kind: job.kind, status: 404 });
      return workerError("NOT_FOUND", 404);
    }
    try {
      const file = await workerInput(job, persistenceInputSources(persistence));
      const sha256 = sha256Of(file.bytes);
      noteHandedInput(jobId, sha256);
      logWorkerRoute("input", { jobId, kind: job.kind, status: 200 });
      return new Response(new Uint8Array(file.bytes), {
        status: 200,
        headers: {
          "Content-Type": file.mimeType,
          "Content-Length": String(file.bytes.byteLength),
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          // An older reader ignores it.
          "X-Content-SHA256": sha256,
        },
      });
    } catch (error) {
      if (!(error instanceof WorkerInputError)) throw error;
      if (error.code === "altered") console.error("stored document does not match its fingerprint", JSON.stringify({ jobId, kind: job.kind }));
      // Another attempt would find the same file: the job ends here instead of spending its attempts.
      await persistence.workerQueue.fail(jobId, workerId, "unreadable");
      const status = error.code === "missing" ? 404 : 422;
      logWorkerRoute("input", { jobId, kind: job.kind, status });
      return workerError(error.code === "missing" ? "INPUT_MISSING" : "INPUT_UNREADABLE", status);
    }
  } catch {
    logWorkerRoute("input", { jobId, status: 500 });
    return workerError("INTERNAL", 500);
  }
}
