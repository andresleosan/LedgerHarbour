import {
  CLAIM_WAIT_MAX_MS,
  LEASE_MS,
  type ClaimedJob,
  outputSchemaFor,
  type ResultRequest,
  type WorkerFailure,
} from "./contract.ts";
import {
  ContractMismatchError,
  ServerError,
  type ServerClient,
} from "./api-client.ts";
import { LeaseLostError, withLease } from "./lease.ts";
import {
  LlmError,
  UnreadableDocumentError,
  type LlmClient,
  type Logger,
  type ModelRuntime,
  type PipelineDeps,
  type Pipelines,
  type WorkerConfig,
} from "./types.ts";

export interface LoopDeps {
  client: ServerClient;
  pipelines: Pipelines;
  llm: LlmClient;
  runtime: ModelRuntime;
  log: Logger;
  config: Pick<WorkerConfig, "kinds">;
  isPaused(): boolean;
  sleep(ms: number): Promise<void>;
  now(): number;
}
export const INTERACTIVE_KINDS = ["line_proposal", "invoice_read"] as const;
export const PAUSE_MS = 5_000;
export const NOT_READY_MS = 30_000;
export const MAX_BACKOFF_MS = 60_000;

function failureOf(error: unknown): WorkerFailure {
  if (error instanceof LlmError) return error.reason;
  if (
    error instanceof UnreadableDocumentError ||
    (error instanceof Error && error.name === "UnreadableDocumentError")
  )
    return "unreadable";
  return "internal";
}
function codeOf(error: unknown) {
  const reason = (error as { reason?: unknown } | null)?.reason;
  return typeof reason === "string" && reason.length <= 40
    ? reason
    : "internal";
}
const isNetwork = (error: unknown) =>
  !(error instanceof ContractMismatchError);

/**
 * Claims work only while the model is ready, runs it under a lease and
 * delivers the result. Interactive jobs run between the pages of a statement.
 * Never changes a job's privacy mode: a failure is delivered as a failure.
 */
export async function runLoop(
  deps: LoopDeps,
  signal: AbortSignal,
): Promise<void> {
  const { client, log, runtime } = deps;
  const interactive = INTERACTIVE_KINDS.filter((kind) =>
    deps.config.kinds.includes(kind),
  );
  let fatal = false;
  let backoff = 0;
  let paused = false;

  const wait = (ms: number) =>
    new Promise<void>((done) => {
      if (signal.aborted) return done();
      const stop = () => done();
      signal.addEventListener("abort", stop, { once: true });
      deps.sleep(ms).then(
        () => {
          signal.removeEventListener("abort", stop);
          done();
        },
        () => {
          signal.removeEventListener("abort", stop);
          done();
        },
      );
    });
  const nextBackoff = () =>
    (backoff = Math.min(MAX_BACKOFF_MS, backoff ? backoff * 2 : 1000));

  async function deliver(job: ClaimedJob, result: ResultRequest, started: number) {
    // What the app would refuse (shape, or larger than the contract allows) is sent as a
    // failure straight away, never posted and posted again.
    const body: ResultRequest =
      result.ok && !outputSchemaFor(job.kind).safeParse(result.output).success
        ? { ok: false, failure: "invalid_answer" }
        : result;
    const deadline = deps.now() + LEASE_MS;
    let delay = 0;
    for (;;) {
      try {
        const answer = await client.result(job.id, body);
        const fields = {
          jobId: job.id,
          kind: job.kind,
          attempt: job.attempt,
          ms: deps.now() - started,
          status: body.ok ? "ok" : body.failure,
        };
        if (answer === "ok") log.info("job_done", fields);
        else log.warn(answer === "lease_lost" ? "lease_lost" : "output_rejected", fields);
        return;
      } catch (error) {
        if (error instanceof ContractMismatchError) {
          fatal = true;
          log.warn("contract_mismatch");
          return;
        }
        delay = Math.min(MAX_BACKOFF_MS, delay ? delay * 2 : 1000);
        log.warn("delivery_failed", {
          jobId: job.id,
          status: error instanceof ServerError ? error.status : "network",
          ms: delay,
        });
        // Past the lease the app has already given the job back.
        if (signal.aborted || deps.now() + delay > deadline) return;
        await wait(delay);
      }
    }
  }

  async function runJob(job: ClaimedJob, nested: boolean) {
    const started = deps.now();
    log.info("job_started", {
      jobId: job.id,
      kind: job.kind,
      attempt: job.attempt,
    });
    const betweenSteps = async () => {
      if (nested || job.kind !== "statement_read" || !interactive.length)
        return;
      while (!signal.aborted && !fatal) {
        let next: ClaimedJob | null;
        try {
          next = await client.claim(interactive, 0, signal);
        } catch (error) {
          if (error instanceof ContractMismatchError) {
            fatal = true;
            log.warn("contract_mismatch");
          }
          return;
        }
        if (!next) return;
        await runJob(next, true);
      }
    };
    let body: ResultRequest;
    try {
      const output = await withLease(
        client,
        job.id,
        { betweenSteps },
        async (ctx) => {
          const pipelineDeps: PipelineDeps = { llm: deps.llm, ctx };
          if (job.kind === "line_proposal")
            return deps.pipelines.line_proposal(job.input, pipelineDeps);
          const file = await client.input(job.id, ctx.signal);
          return job.kind === "invoice_read"
            ? deps.pipelines.invoice_read(file, pipelineDeps)
            : deps.pipelines.statement_read(file, pipelineDeps);
        },
        { signal },
      );
      body = { ok: true, output };
    } catch (error) {
      if (
        error instanceof LeaseLostError ||
        (error instanceof ServerError && error.status === 409)
      ) {
        log.warn("lease_lost", { jobId: job.id, kind: job.kind });
        return;
      }
      if (error instanceof ContractMismatchError) {
        fatal = true;
        log.warn("contract_mismatch");
        return;
      }
      const failure = signal.aborted ? "internal" : failureOf(error);
      log.warn("job_failed", { jobId: job.id, kind: job.kind, failure });
      body = { ok: false, failure };
    }
    await deliver(job, body, started);
  }

  while (!signal.aborted && !fatal) {
    if (deps.isPaused()) {
      if (!paused) log.info("paused");
      paused = true;
      try {
        await runtime.stop();
      } catch (error) {
        log.warn("model_stop_failed", { failure: codeOf(error) });
      }
      await wait(PAUSE_MS);
      continue;
    }
    if (paused) log.info("resumed");
    paused = false;
    // Never claim without the model ready: a busy card spends no attempts.
    try {
      await runtime.ensureReady();
    } catch (error) {
      log.warn("model_not_ready", { failure: codeOf(error) });
      await wait(NOT_READY_MS);
      continue;
    }
    if (signal.aborted) break;
    let job: ClaimedJob | null;
    try {
      job = await client.claim(deps.config.kinds, CLAIM_WAIT_MAX_MS, signal);
      backoff = 0;
    } catch (error) {
      if (!isNetwork(error)) {
        log.warn("contract_mismatch");
        return;
      }
      if (signal.aborted) break;
      log.warn("server_unreachable", {
        status: error instanceof ServerError ? error.status : "network",
        ms: nextBackoff(),
      });
      await wait(backoff);
      continue;
    }
    if (job) await runJob(job, false);
  }
}
