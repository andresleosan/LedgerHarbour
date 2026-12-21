import { randomUUID } from "node:crypto";

import {
  INVOICE_WAIT_MS,
  LEASE_MS,
  MAX_WORKER_ATTEMPTS,
  OCR_TOTAL_BUDGET_MS,
  ONLINE_WINDOW_MS,
  PROPOSAL_WAIT_MS,
  STATEMENT_TTL_MS,
  WORKER_JOB_KINDS,
  outputSchemaFor,
  type WorkerFailure,
  type WorkerJobKind,
} from "./contract";

export { INVOICE_WAIT_MS, MAX_WORKER_ATTEMPTS, OCR_TOTAL_BUDGET_MS, ONLINE_WINDOW_MS, PROPOSAL_WAIT_MS, STATEMENT_TTL_MS };

export type WorkerJobStatus = "queued" | "claimed" | "done" | "failed";

export interface WorkerJob {
  id: string;
  businessId: string;
  kind: WorkerJobKind;
  subjectId: string;
  status: WorkerJobStatus;
  attempts: number;
  payload: unknown | null;
  failure: string | null;
  workerId: string | null;
  leaseUntil: string | null;
  progressPage: number | null;
  progressPages: number | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface WorkerJobStore {
  /** Fails when an active job (queued or claimed) of the same kind and subject exists. */
  insert(job: WorkerJob): Promise<WorkerJob>;
  /** Atomic. The oldest queued, unexpired job among `kinds`, in WORKER_JOB_KINDS order, then by createdAt. */
  claimNext(kinds: readonly WorkerJobKind[], workerId: string, now: Date, leaseMs: number): Promise<WorkerJob | null>;
  update(next: WorkerJob, expected: Pick<WorkerJob, "status" | "attempts" | "updatedAt">): Promise<WorkerJob | null>;
  find(id: string): Promise<WorkerJob | null>;
  findActive(kind: WorkerJobKind, subjectId: string): Promise<WorkerJob | null>;
  /** Claimed with a lease that ran out, or active past expiresAt. */
  listStale(now: Date): Promise<WorkerJob[]>;
  /**
   * How many jobs the reader takes before `job`, of any business: the claimed ones still holding their lease, and the
   * queued, unexpired ones that come first in claim order. Only a number leaves the store, never whose they are.
   */
  countAhead(job: WorkerJob, now: Date): Promise<number>;
}

export type WorkerJobOutcome = { ok: true; output: unknown } | { ok: false; failure: string };
export type WorkerJobEnd = (job: WorkerJob, outcome: WorkerJobOutcome) => Promise<void>;

export interface WorkerQueue {
  enqueue(input: { businessId: string; kind: WorkerJobKind; subjectId: string; payload?: unknown; ttlMs: number }): Promise<WorkerJob>;
  claim(input: { workerId: string; kinds: readonly WorkerJobKind[]; waitMs: number }): Promise<WorkerJob | null>;
  /** The job, while `workerId` holds it (claimed, by this worker, lease not run out); null otherwise. */
  held(jobId: string, workerId: string): Promise<WorkerJob | null>;
  heartbeat(jobId: string, workerId: string, progress?: { page: number; pages: number }): Promise<boolean>;
  complete(jobId: string, workerId: string, output: unknown): Promise<"ok" | "lease_lost" | "invalid_output">;
  fail(jobId: string, workerId: string, failure: WorkerFailure): Promise<"ok" | "lease_lost">;
  cancel(kind: WorkerJobKind, subjectId: string): Promise<void>;
  waitFor(jobId: string, timeoutMs: number): Promise<WorkerJobOutcome>;
  activeFor(kind: WorkerJobKind, subjectId: string): Promise<WorkerJob | null>;
  /** How many jobs go before a queued one (0 when it is not queued). A count only: nothing of other businesses. */
  aheadOf(job: WorkerJob): Promise<number>;
  online(): boolean;
  sweep(): Promise<void>;
}

/** Thrown by a store when an active job of the same kind and subject already exists. */
export class WorkerJobConflictError extends Error {
  readonly name = "WorkerJobConflictError";
}

/**
 * What one app process remembers about the queue outside the store: who waits for which job, idle claims to wake,
 * and when the reader last spoke. The persistence context keeps one per process in `sharedMemory`.
 */
export interface WorkerQueueState {
  lastSeenMs: number | null;
  waiters: Map<string, Set<(outcome: WorkerJobOutcome) => void>>;
  idleClaims: Set<() => void>;
}

export function createWorkerQueueState(): WorkerQueueState {
  return { lastSeenMs: null, waiters: new Map(), idleClaims: new Set() };
}

const ACTIVE: readonly WorkerJobStatus[] = ["queued", "claimed"];
const FINAL_FAILURES: readonly WorkerFailure[] = ["refused", "unreadable"];
const CLAIM_LOOK_MS = 5_000;

function isActive(job: WorkerJob): boolean {
  return ACTIVE.includes(job.status);
}

function copy(job: WorkerJob): WorkerJob {
  return { ...job };
}

/** Claim order: kind priority, then age, then id. Negative when `a` is taken before `b`. */
function claimOrder(a: WorkerJob, b: WorkerJob): number {
  return (
    WORKER_JOB_KINDS.indexOf(a.kind) - WORKER_JOB_KINDS.indexOf(b.kind) ||
    Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
    a.id.localeCompare(b.id)
  );
}

export function createMemoryWorkerJobStore(): WorkerJobStore {
  const jobs = new Map<string, WorkerJob>();
  const activeOf = (kind: WorkerJobKind, subjectId: string) =>
    [...jobs.values()].find((job) => job.kind === kind && job.subjectId === subjectId && isActive(job)) ?? null;
  return {
    async insert(job) {
      if (jobs.has(job.id) || activeOf(job.kind, job.subjectId)) {
        throw new WorkerJobConflictError("An active worker job already exists for this subject.");
      }
      jobs.set(job.id, copy(job));
      return copy(job);
    },
    async claimNext(kinds, workerId, now, leaseMs) {
      const at = now.getTime();
      const next = [...jobs.values()]
        .filter((job) => job.status === "queued" && kinds.includes(job.kind) && Date.parse(job.expiresAt) > at)
        .sort(claimOrder)[0];
      if (!next) return null;
      const claimed: WorkerJob = {
        ...next,
        status: "claimed",
        attempts: next.attempts + 1,
        workerId,
        leaseUntil: new Date(at + leaseMs).toISOString(),
        progressPage: null,
        progressPages: null,
        updatedAt: now.toISOString(),
      };
      jobs.set(claimed.id, claimed);
      return copy(claimed);
    },
    async update(next, expected) {
      const current = jobs.get(next.id);
      if (
        !current ||
        current.status !== expected.status ||
        current.attempts !== expected.attempts ||
        current.updatedAt !== expected.updatedAt
      ) {
        return null;
      }
      jobs.set(next.id, copy(next));
      return copy(next);
    },
    async find(id) {
      const job = jobs.get(id);
      return job ? copy(job) : null;
    },
    async findActive(kind, subjectId) {
      const job = activeOf(kind, subjectId);
      return job ? copy(job) : null;
    },
    async listStale(now) {
      const at = now.getTime();
      return [...jobs.values()]
        .filter(
          (job) =>
            (job.status === "claimed" && job.leaseUntil !== null && Date.parse(job.leaseUntil) <= at) ||
            (isActive(job) && Date.parse(job.expiresAt) <= at),
        )
        .map(copy);
    },
    async countAhead(job, now) {
      const at = now.getTime();
      return [...jobs.values()].filter((other) => {
        if (other.id === job.id || Date.parse(other.expiresAt) <= at) return false;
        if (other.status === "claimed") return other.leaseUntil !== null && Date.parse(other.leaseUntil) > at;
        return other.status === "queued" && claimOrder(other, job) < 0;
      }).length;
    },
  };
}

function cancellableSleep(ms: number): { promise: Promise<void>; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    done = resolve;
    timer = setTimeout(resolve, ms);
  });
  return {
    promise,
    cancel() {
      clearTimeout(timer);
      done();
    },
  };
}

export function createWorkerQueue(
  store: WorkerJobStore,
  options: { onEnd?: WorkerJobEnd; now?: () => Date; state?: WorkerQueueState } = {},
): WorkerQueue {
  const now = options.now ?? (() => new Date());
  const onEnd = options.onEnd ?? (async () => {});
  const state = options.state ?? createWorkerQueueState();

  const seen = () => {
    state.lastSeenMs = now().getTime();
  };

  const resolveWaiters = (jobId: string, outcome: WorkerJobOutcome) => {
    const waiters = state.waiters.get(jobId);
    if (!waiters) return;
    state.waiters.delete(jobId);
    for (const resolve of waiters) resolve(outcome);
  };

  const wakeIdleClaims = () => {
    const claims = [...state.idleClaims];
    state.idleClaims.clear();
    for (const wake of claims) wake();
  };

  const expectedOf = (job: WorkerJob) => ({ status: job.status, attempts: job.attempts, updatedAt: job.updatedAt });

  /**
   * Writes `mutate(job)` with an optimistic check. When only `updatedAt` moved (a heartbeat in between), the job is read
   * again and the write retried, as long as it is the same lease or the same queued turn.
   */
  async function transition(job: WorkerJob, mutate: (current: WorkerJob) => WorkerJob): Promise<WorkerJob | null> {
    let current = job;
    for (let tries = 0; tries < 3; tries += 1) {
      const written = await store.update(mutate(current), expectedOf(current));
      if (written) return written;
      const fresh = await store.find(job.id);
      if (!fresh || fresh.status !== job.status || fresh.attempts !== job.attempts || fresh.workerId !== job.workerId) {
        return null;
      }
      current = fresh;
    }
    return null;
  }

  /** onEnd first; only when it does not throw, the job ends, its payload is dropped and waiters hear the outcome. */
  async function end(job: WorkerJob, outcome: WorkerJobOutcome): Promise<boolean> {
    await onEnd(job, outcome);
    const at = now().toISOString();
    const ended = await transition(job, (current) => ({
      ...current,
      status: outcome.ok ? "done" : "failed",
      failure: outcome.ok ? null : outcome.failure,
      payload: null,
      leaseUntil: null,
      updatedAt: at,
    }));
    if (!ended) return false;
    resolveWaiters(job.id, outcome);
    return true;
  }

  async function requeue(job: WorkerJob): Promise<boolean> {
    const at = now().toISOString();
    const queued = await transition(job, (current) => ({
      ...current,
      status: "queued",
      workerId: null,
      leaseUntil: null,
      progressPage: null,
      progressPages: null,
      updatedAt: at,
    }));
    if (queued) wakeIdleClaims();
    return queued !== null;
  }

  /** A failed attempt: back to the queue while attempts remain, otherwise the end with "attempts". */
  async function retryOrEnd(job: WorkerJob): Promise<boolean> {
    if (job.attempts < MAX_WORKER_ATTEMPTS) return requeue(job);
    return end(job, { ok: false, failure: "attempts" });
  }

  async function held(jobId: string, workerId: string): Promise<WorkerJob | null> {
    const job = await store.find(jobId);
    if (!job || job.status !== "claimed" || job.workerId !== workerId) return null;
    if (job.leaseUntil === null || Date.parse(job.leaseUntil) <= now().getTime()) return null;
    return job;
  }

  async function failHeld(job: WorkerJob, failure: WorkerFailure): Promise<boolean> {
    if (FINAL_FAILURES.includes(failure)) return end(job, { ok: false, failure });
    return retryOrEnd(job);
  }

  async function sweep(): Promise<void> {
    const at = now().getTime();
    for (const job of await store.listStale(now())) {
      try {
        if (isActive(job) && Date.parse(job.expiresAt) <= at) {
          await end(job, { ok: false, failure: job.attempts === 0 ? "worker_offline" : "expired" });
        } else if (job.status === "claimed") {
          await retryOrEnd(job);
        }
      } catch {
        // The job keeps its state; the next sweep tries again.
      }
    }
  }

  return {
    async enqueue(input) {
      const at = now();
      const job = await store.insert({
        id: randomUUID(),
        businessId: input.businessId,
        kind: input.kind,
        subjectId: input.subjectId,
        status: "queued",
        attempts: 0,
        payload: input.payload ?? null,
        failure: null,
        workerId: null,
        leaseUntil: null,
        progressPage: null,
        progressPages: null,
        createdAt: at.toISOString(),
        updatedAt: at.toISOString(),
        expiresAt: new Date(at.getTime() + input.ttlMs).toISOString(),
      });
      wakeIdleClaims();
      return job;
    },

    // ponytail: one app process; with several, poll the store every second.
    async claim({ workerId, kinds, waitMs }) {
      seen();
      await sweep();
      let timedOut = waitMs <= 0;
      const deadline = cancellableSleep(Math.max(0, waitMs));
      void deadline.promise.then(() => {
        timedOut = true;
      });
      try {
        for (;;) {
          const job = await store.claimNext(kinds, workerId, now(), LEASE_MS);
          if (job) {
            seen();
            return job;
          }
          if (timedOut) return null;
          const look = cancellableSleep(CLAIM_LOOK_MS);
          let wake: () => void = () => {};
          const woken = new Promise<void>((resolve) => {
            wake = resolve;
          });
          state.idleClaims.add(wake);
          await Promise.race([woken, look.promise, deadline.promise]);
          state.idleClaims.delete(wake);
          look.cancel();
          seen();
        }
      } finally {
        deadline.cancel();
      }
    },

    held,

    async heartbeat(jobId, workerId, progress) {
      seen();
      const job = await held(jobId, workerId);
      if (!job) return false;
      const at = now();
      const renewed = await transition(job, (current) => ({
        ...current,
        leaseUntil: new Date(at.getTime() + LEASE_MS).toISOString(),
        progressPage: progress ? progress.page : current.progressPage,
        progressPages: progress ? progress.pages : current.progressPages,
        updatedAt: at.toISOString(),
      }));
      return renewed !== null;
    },

    async complete(jobId, workerId, output) {
      seen();
      const job = await held(jobId, workerId);
      if (!job) return "lease_lost";
      const parsed = outputSchemaFor(job.kind).safeParse(output);
      if (!parsed.success) {
        return (await failHeld(job, "invalid_answer")) ? "invalid_output" : "lease_lost";
      }
      return (await end(job, { ok: true, output: parsed.data })) ? "ok" : "lease_lost";
    },

    async fail(jobId, workerId, failure) {
      seen();
      const job = await held(jobId, workerId);
      if (!job) return "lease_lost";
      return (await failHeld(job, failure)) ? "ok" : "lease_lost";
    },

    async cancel(kind, subjectId) {
      for (let tries = 0; tries < 3; tries += 1) {
        const job = await store.findActive(kind, subjectId);
        if (!job) return;
        const cancelled = await store.update(
          { ...job, status: "failed", failure: "cancelled", payload: null, leaseUntil: null, updatedAt: now().toISOString() },
          expectedOf(job),
        );
        if (cancelled) {
          resolveWaiters(job.id, { ok: false, failure: "cancelled" });
          return;
        }
      }
    },

    async waitFor(jobId, timeoutMs) {
      const job = await store.find(jobId);
      if (!job) return { ok: false, failure: "missing" };
      // The queue keeps no result: a job that already ended can only say how it failed.
      if (!isActive(job)) return { ok: false, failure: job.failure ?? "missing" };
      return new Promise<WorkerJobOutcome>((resolve) => {
        let settled = false;
        const waiter = (outcome: WorkerJobOutcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(outcome);
        };
        const timer = setTimeout(() => {
          state.waiters.get(jobId)?.delete(waiter);
          void (async () => {
            const current = await store.find(jobId);
            if (current && isActive(current)) await end(current, { ok: false, failure: "expired" });
          })()
            .catch(() => {})
            .finally(() => waiter({ ok: false, failure: "expired" }));
        }, timeoutMs);
        const waiters = state.waiters.get(jobId) ?? new Set();
        waiters.add(waiter);
        state.waiters.set(jobId, waiters);
      });
    },

    activeFor(kind, subjectId) {
      return store.findActive(kind, subjectId);
    },

    async aheadOf(job) {
      if (job.status !== "queued") return 0;
      return store.countAhead(job, now());
    },

    online() {
      return state.lastSeenMs !== null && now().getTime() - state.lastSeenMs < ONLINE_WINDOW_MS;
    },

    sweep,
  };
}
