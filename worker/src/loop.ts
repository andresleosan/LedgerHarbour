import { createHash } from "node:crypto";
import {
  CLAIM_WAIT_MAX_MS,
  LEASE_MS,
  type ClaimedJob,
  outputSchemaFor,
  type InvoiceReading,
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
import { createBatch } from "./double/batch.ts";
import { fieldsForPerson, type AuditTrail, type ReaderPair, type ReaderRole } from "./double/types.ts";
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
  > &
    Partial<Pick<ModelSwitch, "readersFor" | "secondCanStart">>;
  /** Writes down what is done with each job. Null: nobody does. */
  audit?: AuditTrail | null;
  log: Logger;
  config: Pick<WorkerConfig, "kinds">;
  isPaused(): boolean;
  /** Told about every job that ends. Must not throw nor wait. */
  onFinished?(job: FinishedJob): void;
  sleep(ms: number): Promise<void>;
  now(): number;
}
export const INTERACTIVE_KINDS = ["line_proposal", "invoice_read"] as const;
/** Invoices read at once when two models read each one (see double/batch.ts). Each keeps its own lease and is delivered as it ends. */
export const BATCH_MAX = 3;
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
/** The same pair, telling which of its models were really loaded for the job. */
function watched(pair: ReaderPair, loaded: (role: ReaderRole) => void): ReaderPair {
  return {
    nameOf: (role) => pair.nameOf(role),
    order: () => pair.order(),
    use: (role, work, signal) =>
      pair.use(
        role,
        (llm) => {
          loaded(role);
          return work(llm);
        },
        signal,
      ),
  };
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
  /** Two models read each invoice. */
  const paired = models.readersFor?.("invoice_read") != null;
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

  /**
   * An invoice and, if more are waiting, up to BATCH_MAX together. One that comes back after a failed attempt is read
   * alone: if it is the paper that brings the reader down, it does not spend the attempts of the others.
   */
  async function runInvoices(job: ClaimedJob) {
    const pair = paired && job.kind === "invoice_read" && job.attempt === 1 ? models.readersFor?.("invoice_read") : null;
    if (!pair) return runJob(job);
    const running: Promise<void>[] = [];
    const more = () => running.length < BATCH_MAX && !signal.aborted && !fatal && !deps.isPaused();
    const take = (kinds: WorkerJobKind[]) => client.claim(kinds, 0, signal).catch(() => null);
    const batch = createBatch(pair, {
      // What a person is waiting for does not wait for the batch. Asked together with the invoices, the app gives its turn
      // to each: the questions nobody waits for go after them.
      async between(loaded) {
        if (loaded !== "first" || !interactive.includes("line_proposal") || !models.sameModel("invoice_read", "line_proposal") || signal.aborted || fatal) return;
        const next = await take(more() ? ["line_proposal", "invoice_read"] : ["line_proposal"]);
        if (next?.kind === "invoice_read") add(next);
        else if (next) await runJob(next, "invoice_read");
      },
    });
    const add = (invoice: ClaimedJob) => {
      const { readers, leave } = batch.join();
      running.push(runJob(invoice, undefined, readers).finally(leave));
    };
    add(job);
    while (more()) {
      const next = await take(["invoice_read"]);
      if (!next) break;
      add(next);
    }
    // One may join while the others are read.
    for (let i = 0; i < running.length; i++) await running[i];
  }

  /** `within`: the kind of the job this one runs inside of, whose model it shares. `shared`: the readers of its batch. */
  async function runJob(job: ClaimedJob, within?: WorkerJobKind, shared?: ReaderPair) {
    const started = deps.now();
    let model = "";
    const audit = deps.audit?.open({
      jobId: job.id,
      kind: job.kind,
      attempt: job.attempt,
      privacy: job.input.privacy ?? "local",
      scope: job.input.scope ?? null,
    });
    const finish = (body: ResultRequest | null, delivered: boolean) => {
      const ended = deps.now();
      const result = !delivered ? "not_delivered" : body?.ok ? "ok" : "failed";
      const failure = body && !body.ok ? body.failure : null;
      audit?.close({
        result,
        failure,
        forPerson: body?.ok && job.kind === "invoice_read" ? fieldsForPerson(body.output as InvoiceReading) : [],
      });
      deps.onFinished?.({
        jobId: job.id,
        kind: job.kind,
        attempt: job.attempt,
        startedAt: new Date(started).toISOString(),
        finishedAt: new Date(ended).toISOString(),
        ms: ended - started,
        result,
        failure,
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
        // An invoice that two models read would take this one off the card: it waits for its turn.
        const nestable = interactive.filter((kind) => models.sameModel(job.kind, kind) && !(kind === "invoice_read" && paired));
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
          const pair = within ? null : (shared ?? models.readersFor?.(job.kind) ?? null);
          const used = new Set<ReaderRole>();
          const readers =
            pair &&
            watched(pair, (role) => {
              used.add(role);
              model = (["first", "second"] as const).filter((r) => used.has(r)).map((r) => pair.nameOf(r)).join(" + ");
            });
          // With two readers the pipeline loads each one when its turn comes.
          if (!readers)
            try {
              if (within) models.borrow(job.kind, within);
              else await models.prepare(job.kind, ctx.signal);
            } finally {
              model = models.modelNameFor(job.kind);
            }
          const pipelineDeps: PipelineDeps = { llm: models.llmFor(job.kind), ctx, readers, audit };
          if (job.kind === "line_proposal")
            return deps.pipelines.line_proposal(job.input, pipelineDeps);
          const file = await client.input(job.id, ctx.signal);
          audit?.document({
            sha256: createHash("sha256").update(file.bytes).digest("hex"),
            bytes: file.bytes.byteLength,
            mimeType: file.mimeType,
          });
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
    // Another invoice that is already waiting starts with the model the last one ended with, unless a person waits for an answer.
    const startable = models.secondCanStart?.() ?? [];
    if (startable.length) {
      const next = await client.claim(deps.config.kinds.filter((kind) => kind === "line_proposal" || startable.includes(kind)), 0, signal).catch(() => null);
      if (next) {
        await runInvoices(next);
        continue;
      }
      if (signal.aborted) break;
    }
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
    if (job) await runInvoices(job);
  }
}
