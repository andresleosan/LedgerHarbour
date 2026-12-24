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
import { withDocuments, type DocumentSession } from "./documents/sandbox.ts";
import { createBatch, type Question } from "./double/batch.ts";
import { fieldsForPerson, type AuditTrail, type ReaderPair, type ReaderRole } from "./double/types.ts";
import { LeaseLostError, LOOK_MS, sleepWatch, withLease } from "./lease.ts";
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
    Partial<Pick<ModelSwitch, "readersFor" | "secondCanStart" | "doubt">>;
  /** Writes down what is done with each job. Null: nobody does. */
  audit?: AuditTrail | null;
  log: Logger;
  config: Pick<WorkerConfig, "kinds">;
  /** Whether this PC lets documents be opened (documents/check.ts). While it does not, no job is taken. */
  documents?: {
    /** Null when it does; if not, the code of what went wrong. */
    check(signal: AbortSignal): Promise<string | null>;
    /** Told each time it is known. */
    told(code: string | null): void;
  };
  isPaused(): boolean;
  /** Told about every job that ends. Must not throw nor wait. */
  onFinished?(job: FinishedJob): void;
  sleep(ms: number): Promise<void>;
  now(): number;
  /** 0 to 1: spreads the waits between deliveries. None by default. */
  random?(): number;
}
export const INTERACTIVE_KINDS = ["line_proposal", "invoice_read"] as const;
/** Invoices read at once when two models read each one (see double/batch.ts). Each keeps its own lease and is delivered as it ends. */
export const BATCH_MAX = 3;
export const PAUSE_MS = 5_000;
export const NOT_READY_MS = 30_000;
export const MAX_BACKOFF_MS = 60_000;
/** Longest wait between two tries to deliver: a network that is back is noticed soon. */
const MAX_DELIVERY_WAIT_MS = 15_000;
/** Longest rest when job after job finds the engine without an answer. */
const MAX_REST_MS = 5 * 60_000;
/** How often a PC that does not let documents be opened is tried again. */
export const DOCUMENTS_REST_MS = 2 * 60_000;
/** How long, and how many, results that could not be delivered are kept, in memory only. */
const KEEP_RESULT_MS = 30 * 60_000;
const MAX_KEPT_RESULTS = 20;

/** A reading that is done and that the app does not have. */
interface KeptResult {
  kind: WorkerJobKind;
  body: ResultRequest & { ok: true };
  /** Of what was read: the same job with another file is read again. */
  sha256: string;
  at: number;
  /** Tells the history how it ended; null once told (the app gave the job back, and may hand it over again). */
  finish: ((delivered: boolean) => void) | null;
}

function failureOf(error: unknown): WorkerFailure {
  if (error instanceof LlmError) return error.reason;
  if (
    error instanceof UnreadableDocumentError ||
    // Larger than any document may be, whatever the app said when it was uploaded.
    (error instanceof ServerError && error.status === 413) ||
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
const sha256Of = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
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
  /** Jobs in a row that found the engine without an answer, or could not open their document. */
  let unanswered = 0;
  /** Documents can be opened, as far as is known. Looked at before the first job and after any trouble. */
  let opens = !deps.documents;
  const cannotOpen = (code: string) => {
    if (!deps.documents) return;
    opens = false;
    deps.documents.told(code);
  };
  const kept = new Map<string, KeptResult>();
  const slept = sleepWatch(deps.now);
  /** After a sleep the engine is asked for a token before it is trusted with a document. */
  const look = () => {
    const ms = slept();
    if (!ms) return;
    log.info("woke_up", { ms });
    models.doubt?.("check");
  };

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

  /** A wait that a pause cuts short. */
  async function rest(ms: number) {
    for (let left = ms; left > 0 && !signal.aborted && !deps.isPaused(); left -= PAUSE_MS) await wait(Math.min(left, PAUSE_MS));
  }
  function forget(id: string, delivered = false) {
    kept.get(id)?.finish?.(delivered);
    kept.delete(id);
  }
  /** Offers again what the app could not take while the network was down. The app says no if the job is no longer ours. */
  async function deliverKept() {
    for (const [id, result] of kept) {
      if (deps.now() - result.at > KEEP_RESULT_MS) forget(id);
      else if (result.finish && !signal.aborted)
        try {
          const answer = await client.result(id, result.body);
          if (answer === "lease_lost") {
            // It may be back in the queue: if it comes again with the same file, it is not read again.
            result.finish(false);
            result.finish = null;
          } else {
            log.info("late_delivery", { jobId: id, kind: result.kind, status: answer });
            forget(id, answer === "ok");
          }
        } catch (error) {
          if (error instanceof ContractMismatchError) throw error;
          return;
        }
    }
  }

  /** What was sent in the end, and whether the app took it: null when it could not be told. */
  async function deliver(job: ClaimedJob, result: ResultRequest, started: number): Promise<{ body: ResultRequest; delivered: boolean | null }> {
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
        delay = Math.min(MAX_DELIVERY_WAIT_MS, delay ? delay * 2 : 1000);
        const next = Math.round(delay * (1 + 0.5 * (deps.random?.() ?? 0)));
        log.warn("delivery_failed", {
          jobId: job.id,
          status: error instanceof ServerError ? error.status : "network",
          ms: next,
        });
        // Past the lease the app may have given the job back: other work goes on and the result waits here.
        if (signal.aborted || deps.now() + next > deadline) return { body, delivered: null };
        await wait(next);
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
    let invoices = 0;
    let asking = 0;
    const open = () => !signal.aborted && !fatal && opens && !deps.isPaused();
    const more = () => invoices < BATCH_MAX && open();
    const take = (kinds: WorkerJobKind[]) => client.claim(kinds, 0, signal).catch(() => null);
    const batch = createBatch(pair, {
      // A question joins the batch, one at a time. The one a person is waiting for goes next, whatever model is on the card;
      // one nobody waits for (an imported line, without the owner's words) when the main reader's turn comes. Asked for
      // together with the invoices, the app gives them in its own order: those nobody waits for, after the invoices.
      async between(answers) {
        const kinds: WorkerJobKind[] = [
          ...(answers && !asking && open() && interactive.includes("line_proposal") && models.sameModel("invoice_read", "line_proposal") ? (["line_proposal"] as const) : []),
          ...(more() ? (["invoice_read"] as const) : []),
        ];
        const next = kinds.length ? await take(kinds) : null;
        if (next) add(next);
      },
    });
    const add = (next: ClaimedJob) => {
      const { readers, ask, leave } = batch.join();
      if (next.kind !== "line_proposal") {
        invoices++;
        running.push(runJob(next, undefined, readers).finally(leave));
        return;
      }
      asking++;
      const over = () => (asking--, leave());
      running.push(runJob(next, "invoice_read", undefined, ask(next.input.ownerText.trim() !== "")).finally(over));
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

  /** `within`: the kind of the job this one runs inside of, whose model it shares. `shared`, `ask`: its readers, or its turn, in a batch. */
  async function runJob(job: ClaimedJob, within?: WorkerJobKind, shared?: ReaderPair, ask?: Question) {
    // The document is opened in a process of its own, which starts now and is gone when the job ends.
    await withDocuments({ log, warm: job.kind !== "line_proposal" }, (documents) => runWith(documents, job, within, shared, ask));
  }
  async function runWith(documents: DocumentSession, job: ClaimedJob, within?: WorkerJobKind, shared?: ReaderPair, ask?: Question) {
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
      while (!signal.aborted && !fatal && opens) {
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
    /** Why this PC did not let the document be opened. */
    let stopped: string | null = null;
    /** Fingerprint of what this job reads. */
    let sha256 = job.kind === "line_proposal" ? sha256Of(JSON.stringify(job.input)) : "";
    /** Read before, and never delivered. */
    const before = kept.get(job.id);
    forget(job.id);
    try {
      const output = await withLease(
        client,
        job.id,
        { betweenSteps },
        async (ctx) => {
          documents.follow(ctx.signal);
          const download = async () => {
            const file = await client.input(job.id, ctx.signal);
            sha256 = sha256Of(file.bytes);
            audit?.document({ sha256, bytes: file.bytes.byteLength, mimeType: file.mimeType });
            return file;
          };
          const early = before && job.kind !== "line_proposal" ? await download() : null;
          if (before?.kind === job.kind && before.sha256 === sha256) {
            log.info("result_reused", { jobId: job.id, kind: job.kind });
            return before.body.output;
          }
          // Under the lease, so the app hears from us while a model loads.
          const pair = within ? null : (shared ?? models.readersFor?.(job.kind) ?? null);
          const used = new Set<ReaderRole>();
          const readers =
            pair &&
            watched(pair, (role) => {
              used.add(role);
              model = (["first", "second"] as const).filter((r) => used.has(r)).map((r) => pair.nameOf(r)).join(" + ");
            });
          if (job.kind === "line_proposal" && ask) {
            const { input } = job;
            return ask(() => {
              models.borrow("line_proposal", "invoice_read");
              model = models.modelNameFor("line_proposal");
              return deps.pipelines.line_proposal(input, { llm: models.llmFor("line_proposal"), ctx, readers: null, audit });
            }, ctx.signal);
          }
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
          const file = early ?? (await download());
          return job.kind === "invoice_read"
            ? deps.pipelines.invoice_read(file, pipelineDeps, job.input)
            : deps.pipelines.statement_read(file, pipelineDeps, job.input);
        },
        { signal, now: deps.now },
      );
      if (documents.blocked) throw documents.blocked;
      // A document that went over the limits is unreadable, whatever could be made of the rest of it.
      if (documents.failed) throw new UnreadableDocumentError();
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
      // The app has already ended the job: it cannot hand its file over.
      if (error instanceof ServerError && (error.status === 404 || error.status === 422)) {
        log.warn("job_failed", { jobId: job.id, kind: job.kind, failure: "unreadable", status: error.status });
        finish({ ok: false, failure: "unreadable" }, true);
        return;
      }
      // Two processes ended with this document in hand: the document's fault only if one of ours still opens.
      stopped = documents.blocked?.code ?? (documents.failed === "ended" && !signal.aborted ? ((await deps.documents?.check(signal)) ?? null) : null);
      if (stopped && !signal.aborted) {
        log.warn("documents_blocked", { jobId: job.id, failure: stopped });
        cannotOpen(stopped);
      }
      const failure = signal.aborted || stopped ? "internal" : documents.failed ? "unreadable" : failureOf(error);
      log.warn("job_failed", { jobId: job.id, kind: job.kind, failure });
      body = { ok: false, failure };
    }
    unanswered = body.ok ? 0 : stopped || body.failure === "model_unavailable" ? unanswered + 1 : unanswered;
    const sent = await deliver(job, body, started);
    if (sent.delivered !== null || !sent.body.ok || !sha256 || signal.aborted) return finish(sent.body, sent.delivered === true);
    kept.set(job.id, { kind: job.kind, body: sent.body, sha256, at: deps.now(), finish: (delivered) => finish(sent.body, delivered) });
    log.warn("result_kept", { jobId: job.id, kind: job.kind });
    if (kept.size > MAX_KEPT_RESULTS) forget(kept.keys().next().value!);
  }

  const watch = setInterval(look, LOOK_MS);
  watch.unref();
  try {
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
      look();
      try {
        await deliverKept();
      } catch {
        log.warn("contract_mismatch");
        return;
      }
      // Never claim either while documents cannot be opened: the queue is not spent on it, and nothing is opened any other way.
      if (!opens && deps.documents) {
        const code = await deps.documents.check(signal);
        if (signal.aborted) break;
        deps.documents.told(code);
        if (code) {
          log.warn("documents_blocked", { failure: code, ms: DOCUMENTS_REST_MS });
          await rest(DOCUMENTS_REST_MS);
          continue;
        }
        opens = true;
      }
      // Job after job without an answer, although the engine was started again: the queue is not spent on it.
      if (unanswered > 1) {
        const ms = Math.min(MAX_REST_MS, NOT_READY_MS * 2 ** (unanswered - 2));
        log.warn("engine_resting", { ms });
        await rest(ms);
        if (signal.aborted) break;
        if (deps.isPaused()) continue;
      }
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
  } finally {
    clearInterval(watch);
    for (const id of [...kept.keys()]) forget(id);
  }
}
