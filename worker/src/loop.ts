import {
  CLAIM_WAIT_MAX_MS,
  LEASE_MS,
  type ClaimedJob,
  outputSchemaFor,
  type ResultRequest,
  type LineProposalInput,
  type WorkerFailure,
  type WorkerJobKind,
} from "./contract.ts";
import {
  ContractMismatchError,
  ServerError,
  type ServerClient,
} from "./api-client.ts";
import { LeaseLostError, withLease } from "./lease.ts";
import type { ModelSwitch } from "./model/model-switch.ts";
import type { HistoryDetail } from "./panel/types.ts";
import {
  LlmError,
  UnreadableDocumentError,
  type Logger,
  type PipelineDeps,
  type Pipelines,
  type WorkerConfig,
} from "./types.ts";

/** A job that ended, delivered or not, for the history kept on this PC. */
export type FinishedJob = Omit<HistoryDetail, "id" | "summary">;

export interface LoopDeps {
  client: ServerClient;
  pipelines: Pipelines;
  models: Pick<
    ModelSwitch,
    "ensureReady" | "stop" | "readyKinds" | "sameModel" | "borrow" | "prepare" | "llmFor" | "modelNameFor"
  >;
  log: Logger;
  config: Pick<WorkerConfig, "kinds">;
  isPaused(): boolean;
  /** Told about every job that ends. Must not throw nor wait. */
  onFinished?(job: FinishedJob): void;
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
/** The history keeps the line and its options, not the list of people to hide. */
function withoutNames(input: LineProposalInput): LineProposalInput {
  const kept = { ...input };
  delete kept.privateNames;
  delete kept.scope;
  return kept;
}
const isNetwork = (error: unknown) =>
  !(error instanceof ContractMismatchError);

/**
 * Claims work only while the model is ready, runs it under a lease and
 * delivers the result. Interactive jobs run between the pages of a statement
 * when they use the model already loaded for it.
 * Never changes a job's privacy mode: a failure is delivered as a failure.
 */
export async function runLoop(
  deps: LoopDeps,
  signal: AbortSignal,
): Promise<void> {
  const { client, log, models } = deps;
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

  /** What was sent in the end, and whether the app took it. */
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
        return { body, delivered: answer === "ok" };
      } catch (error) {
        if (error instanceof ContractMismatchError) {
          fatal = true;
          log.warn("contract_mismatch");
          return { body, delivered: false };
        }
        delay = Math.min(MAX_BACKOFF_MS, delay ? delay * 2 : 1000);
        log.warn("delivery_failed", {
          jobId: job.id,
          status: error instanceof ServerError ? error.status : "network",
          ms: delay,
        });
        // Past the lease the app has already given the job back.
        if (signal.aborted || deps.now() + delay > deadline) return { body, delivered: false };
        await wait(delay);
      }
    }
  }

  /** `within`: the kind of the job this one runs inside of, whose model it shares. */
  async function runJob(job: ClaimedJob, within?: WorkerJobKind) {
    const started = deps.now();
    let model = "";
    const finish = (body: ResultRequest | null, delivered: boolean) => {
      const ended = deps.now();
      deps.onFinished?.({
        jobId: job.id,
        kind: job.kind,
        attempt: job.attempt,
        startedAt: new Date(started).toISOString(),
        finishedAt: new Date(ended).toISOString(),
        ms: ended - started,
        result: !delivered ? "not_delivered" : body?.ok ? "ok" : "failed",
        failure: body && !body.ok ? body.failure : null,
        model,
        output: body?.ok ? body.output : null,
        input: job.kind === "line_proposal" ? withoutNames(job.input) : null,
      });
    };
    log.info("job_started", {
      jobId: job.id,
      kind: job.kind,
      attempt: job.attempt,
    });
    const betweenSteps = async () => {
      if (within || job.kind !== "statement_read") return;
      while (!signal.aborted && !fatal) {
        // Looked at every time: the owner may choose another model meanwhile.
        const nestable = interactive.filter((kind) => models.sameModel(job.kind, kind));
        if (!nestable.length) return;
        let next: ClaimedJob | null;
        try {
          next = await client.claim(nestable, 0, signal);
        } catch (error) {
          if (error instanceof ContractMismatchError) {
            fatal = true;
            log.warn("contract_mismatch");
          }
          return;
        }
        if (!next) return;
        await runJob(next, job.kind);
      }
    };
    let body: ResultRequest;
    try {
      const output = await withLease(
        client,
        job.id,
        { betweenSteps },
        async (ctx) => {
          // Under the lease, so the app hears from us while a model loads.
          try {
            if (within) models.borrow(job.kind, within);
            else await models.prepare(job.kind, ctx.signal);
          } finally {
            model = models.modelNameFor(job.kind);
          }
          const pipelineDeps: PipelineDeps = { llm: models.llmFor(job.kind), ctx };
          if (job.kind === "line_proposal")
            return deps.pipelines.line_proposal(job.input, pipelineDeps);
          const file = await client.input(job.id, ctx.signal);
          return job.kind === "invoice_read"
            ? deps.pipelines.invoice_read(file, pipelineDeps, job.input)
            : deps.pipelines.statement_read(file, pipelineDeps, job.input);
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
        finish(null, false);
        return;
      }
      if (error instanceof ContractMismatchError) {
        fatal = true;
        log.warn("contract_mismatch");
        finish(null, false);
        return;
      }
      const failure = signal.aborted ? "internal" : failureOf(error);
      log.warn("job_failed", { jobId: job.id, kind: job.kind, failure });
      body = { ok: false, failure };
    }
    const sent = await deliver(job, body, started);
    finish(sent.body, sent.delivered);
  }

  while (!signal.aborted && !fatal) {
    if (deps.isPaused()) {
      if (!paused) log.info("paused");
      paused = true;
      try {
        await models.stop();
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
      await models.ensureReady(signal);
    } catch (error) {
      if (signal.aborted) break;
      log.warn("model_not_ready", { failure: codeOf(error) });
      await wait(NOT_READY_MS);
      continue;
    }
    if (signal.aborted) break;
    const kinds = models.readyKinds(deps.config.kinds);
    if (!kinds.length) {
      await wait(NOT_READY_MS);
      continue;
    }
    let job: ClaimedJob | null;
    try {
      job = await client.claim(kinds, CLAIM_WAIT_MAX_MS, signal);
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
    if (job) await runJob(job);
  }
}
