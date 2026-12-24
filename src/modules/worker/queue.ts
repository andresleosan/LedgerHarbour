import { randomUUID } from "node:crypto";

import {
  INVOICE_WAIT_MS,
  LEASE_MS,
  MAX_WORKER_ATTEMPTS,
  OCR_TOTAL_BUDGET_MS,
  ONLINE_WINDOW_MS,
  PROPOSAL_WAIT_MS,
  STATEMENT_TTL_MS,
  outputSchemaFor,
  type WorkerFailure,
  type WorkerJobKind,
} from "./contract";
import { AUTO_PROPOSAL_KEEP_MS, isAutoProposal, keptProposalOf } from "./auto-proposal";
import { inClaimOrder, SERVED_WINDOW_MS } from "./turns";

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
  /** While claimed, until when its worker holds it. While queued, not before when it may be taken again (RETRY_AFTER_MS). */
  leaseUntil: string | null;
  progressPage: number | null;
  progressPages: number | null;
  /**
   * Migration 0028: a line proposal's answer (option, reason, rule text, source), kept from the end of the job until the
   * request that waits for it reads it, or RESULT_KEEP_MS at most, so a request in another app process gets it too.
   * For an automatic proposal, a KeptProposal: kept until its line stops waiting, or AUTO_PROPOSAL_KEEP_MS at most.
   * Never set for invoices or statements: their answer is settled into the app before the job ends.
   */
  result?: unknown | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface WorkerJobStore {
  /** Fails when an active job (queued or claimed) of the same kind and subject exists. */
  insert(job: WorkerJob): Promise<WorkerJob>;
  /** Atomic. The first queued, unexpired job among `kinds` that may be taken now, in the order of ./turns.ts. */
  claimNext(kinds: readonly WorkerJobKind[], workerId: string, now: Date, leaseMs: number): Promise<WorkerJob | null>;
  /** Writes `next` only while the job still has the expected status, attempts, updatedAt and workerId. */
  update(next: WorkerJob, expected: Pick<WorkerJob, "status" | "attempts" | "updatedAt" | "workerId">): Promise<WorkerJob | null>;
  find(id: string): Promise<WorkerJob | null>;
  findActive(kind: WorkerJobKind, subjectId: string): Promise<WorkerJob | null>;
  /** The subjects of a business's active, unexpired jobs of one kind. */
  activeSubjects(kind: WorkerJobKind, businessId: string, now: Date): Promise<string[]>;
  /** A business's active jobs of one kind, expired or not. */
  activeJobs(kind: WorkerJobKind, businessId: string): Promise<WorkerJob[]>;
  /** Claimed with a lease that ran out, or active past expiresAt. */
  listStale(now: Date): Promise<WorkerJob[]>;
  /**
   * How many jobs the reader takes before each queued one (job id → count), of any business: the claimed ones still holding
   * their lease, and the queued, unexpired ones that come first in claim order. Only the numbers mean anything outside.
   */
  countAhead(now: Date): Promise<Map<string, number>>;
  /** Notes that the reader `workerId` spoke to the app at `at` (an earlier time never moves it back). */
  markSeen(workerId: string, at: Date): Promise<void>;
  /** When any reader last spoke to any app process; null when none ever did. */
  lastSeen(): Promise<Date | null>;
  /** Empties the kept results of jobs that ended before `before` (nobody came for them); automatic proposals, before `autoBefore`. */
  dropResults(before: Date, autoBefore: Date): Promise<void>;
  /** Every automatic proposal of one business, ended ones included, without payloads, the latest first. */
  autoProposals(businessId: string): Promise<AutoProposalJob[]>;
  /** Empties the kept answers of these automatic proposals of one business. */
  forgetAutoProposals(businessId: string, subjectIds: readonly string[]): Promise<void>;
}

export type AutoProposalJob = Pick<WorkerJob, "subjectId" | "status" | "attempts" | "result" | "updatedAt">;

export type WorkerJobOutcome = { ok: true; output: unknown } | { ok: false; failure: string };
/** What the app does with a job's end. "settled": an automatic proposal was filed, so its answer need not be kept. */
export type WorkerJobEnd = (job: WorkerJob, outcome: WorkerJobOutcome) => Promise<void | "settled">;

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
  /** What a business still has waiting for, or with, the reader: the subjects of its jobs of one kind, in one look. */
  activeSubjects(kind: WorkerJobKind, businessId: string): Promise<string[]>;
  /** A business's automatic proposals, with the answers still kept, the latest first. */
  autoProposals(businessId: string): Promise<AutoProposalJob[]>;
  /** Drops the kept answers whose lines no longer wait. */
  forgetAutoProposals(businessId: string, subjectIds: readonly string[]): Promise<void>;
  /** A business's active jobs of one kind, for a screen that follows several papers at once. */
  activeJobs(kind: WorkerJobKind, businessId: string): Promise<WorkerJob[]>;
  /** How many jobs go before a queued one (0 when it is not queued). A count only: nothing of other businesses. */
  aheadOf(job: WorkerJob): Promise<number>;
  /** The same for several jobs with one look at the store: job id → how many go before it. */
  aheadOfAll(jobs: readonly WorkerJob[]): Promise<Map<string, number>>;
  /** Whether a reader spoke to the app, through this process or another, in the last ONLINE_WINDOW_MS. */
  online(): Promise<boolean>;
  /** Whether a reader spoke to the app in the last `ms`. */
  heardWithin(ms: number): Promise<boolean>;
  sweep(): Promise<void>;
  /** sweep(), at most every SWEEP_EVERY_MS per process: for screens that ask again and again. */
  sweepNowAndThen(): Promise<void>;
}

/** Thrown by a store when an active job of the same kind and subject already exists. */
export class WorkerJobConflictError extends Error {
  readonly name = "WorkerJobConflictError";
}

/**
 * What one app process keeps about the queue besides the store, only to answer sooner: who waits here for which job,
 * idle claims to wake, when the reader last spoke here, and when this process last wrote that down or swept. The truth
 * is in the store, which every process shares: a wait also looks at the store, `online()` falls back to the store's last
 * signal, and an idle claim looks at the store every CLAIM_LOOK_MS. The persistence context keeps one per process in
 * `sharedMemory`.
 */
export interface WorkerQueueState {
  lastSeenMs: number | null;
  lastSeenWrittenMs?: number | null;
  lastSweepMs?: number | null;
  waiters: Map<string, Set<(outcome: WorkerJobOutcome) => void>>;
  idleClaims: Set<() => void>;
}

export function createWorkerQueueState(): WorkerQueueState {
  return { lastSeenMs: null, lastSeenWrittenMs: null, lastSweepMs: null, waiters: new Map(), idleClaims: new Set() };
}

const ACTIVE: readonly WorkerJobStatus[] = ["queued", "claimed"];
const FINAL_FAILURES: readonly WorkerFailure[] = ["refused", "unreadable"];
/** Failures of the reader's PC or of the way to it, not of the paper: another attempt at once would meet the same. */
const PASSING_FAILURES: readonly WorkerFailure[] = ["model_unavailable", "internal"];
/**
 * How long a job waits after its first and its second attempt ended in one of them, so a bad minute does not use up all
 * three. Not a person's question: they are looking at the screen, and an answer that will not come is said at once.
 */
export const RETRY_AFTER_MS = [30_000, 5 * 60_000] as const;
const CLAIM_LOOK_MS = 5_000;
/** How often a waiting request looks at the store, for an end another app process wrote. */
export const WAIT_POLL_MS = 1_000;
/** A claim sweeps at most this often per process (the reader claims again and again). */
export const SWEEP_EVERY_MS = 5_000;
/** The reader's signal is written to the store at most this often per process. */
export const SEEN_WRITE_MS = 10_000;
/** How long a proposal's answer waits in the store for the request in another process. */
export const RESULT_KEEP_MS = 120_000;
/** How long an app process may take to settle a job's end before another may end it instead. */
export const SETTLE_LEASE_MS = 60_000;
/**
 * The worker id an app process writes on a job while it settles its end: the lock that lets exactly one end win. It
 * cannot be a reader's (those are [a-z0-9-]), so the reader holding the job loses it the moment its end is taken.
 */
const SETTLE_PREFIX = "app:settle:";

function isActive(job: WorkerJob): boolean {
  return ACTIVE.includes(job.status);
}

function copy(job: WorkerJob): WorkerJob {
  return { ...job };
}

/** Characters PostgreSQL refuses in a text or a JSON (NUL, half of a surrogate pair): one of them would lose the whole answer. */
const UNSTORABLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

/** What the reader answered, without those characters. */
function storable(value: unknown): unknown {
  if (typeof value === "string") return value.replace(UNSTORABLE, "").toWellFormed();
  if (Array.isArray(value)) return value.map(storable);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, storable(entry)]));
  return value;
}

/** An app process is settling this job's end, and its time to do so has not run out. */
function settling(job: WorkerJob, at: number): boolean {
  return job.status === "claimed" && (job.workerId?.startsWith(SETTLE_PREFIX) ?? false) && job.leaseUntil !== null && Date.parse(job.leaseUntil) > at;
}

export function createMemoryWorkerJobStore(): WorkerJobStore {
  const jobs = new Map<string, WorkerJob>();
  const seen = new Map<string, number>();
  const activeOf = (kind: WorkerJobKind, subjectId: string) =>
    [...jobs.values()].find((job) => job.kind === kind && job.subjectId === subjectId && isActive(job)) ?? null;
  const live = (job: WorkerJob, at: number) => Date.parse(job.expiresAt) > at;
  const inOrder = (queued: readonly WorkerJob[], now: Date) => {
    const served = new Map<string, number>();
    for (const job of jobs.values()) {
      const at = Date.parse(job.updatedAt);
      if (job.workerId !== null && at > now.getTime() - SERVED_WINDOW_MS) served.set(job.businessId, Math.max(served.get(job.businessId) ?? 0, at));
    }
    return inClaimOrder(queued, served, now);
  };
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
      const next = inOrder([...jobs.values()].filter((job) =>
        job.status === "queued" && kinds.includes(job.kind) && live(job, at) && (job.leaseUntil === null || Date.parse(job.leaseUntil) <= at)), now)[0];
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
        current.updatedAt !== expected.updatedAt ||
        current.workerId !== expected.workerId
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
    async activeSubjects(kind, businessId, now) {
      return [...jobs.values()]
        .filter((job) => job.kind === kind && job.businessId === businessId && isActive(job) && Date.parse(job.expiresAt) > now.getTime())
        .map((job) => job.subjectId);
    },
    async activeJobs(kind, businessId) {
      return [...jobs.values()].filter((job) => job.kind === kind && job.businessId === businessId && isActive(job)).map(copy);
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
    async countAhead(now) {
      const at = now.getTime();
      const all = [...jobs.values()].filter((job) => live(job, at));
      const taken = all.filter((job) => job.status === "claimed" && job.leaseUntil !== null && Date.parse(job.leaseUntil) > at).length;
      return new Map(inOrder(all.filter((job) => job.status === "queued"), now).map((job, index) => [job.id, taken + index]));
    },
    async markSeen(workerId, at) {
      seen.set(workerId, Math.max(seen.get(workerId) ?? 0, at.getTime()));
    },
    async lastSeen() {
      return seen.size === 0 ? null : new Date(Math.max(...seen.values()));
    },
    async dropResults(before, autoBefore) {
      for (const job of jobs.values()) {
        if (job.result != null && Date.parse(job.updatedAt) < (isAutoProposal(job) ? autoBefore : before).getTime()) jobs.set(job.id, { ...job, result: null });
      }
    },
    async autoProposals(businessId) {
      return [...jobs.values()]
        .filter((job) => job.businessId === businessId && isAutoProposal(job))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
        .map(({ subjectId, status, attempts, result, updatedAt }) => ({ subjectId, status, attempts, result: result ?? null, updatedAt }));
    },
    async forgetAutoProposals(businessId, subjectIds) {
      for (const job of jobs.values()) {
        if (job.businessId === businessId && isAutoProposal(job) && subjectIds.includes(job.subjectId)) jobs.set(job.id, { ...job, result: null });
      }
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
  options: { onEnd?: WorkerJobEnd; now?: () => Date; state?: WorkerQueueState; waitPollMs?: number } = {},
): WorkerQueue {
  const now = options.now ?? (() => new Date());
  const onEnd = options.onEnd ?? (async () => {});
  const state = options.state ?? createWorkerQueueState();
  const waitPollMs = options.waitPollMs ?? WAIT_POLL_MS;

  /** Within `windowMs` of `since` (a clock that went back counts as not within). */
  const within = (since: number | null | undefined, at: number, windowMs: number) =>
    since !== null && since !== undefined && at >= since && at - since < windowMs;

  /** The reader spoke: noted here at once, and in the store (for the other processes) at most every SEEN_WRITE_MS. */
  async function seen(workerId: string): Promise<void> {
    const at = now().getTime();
    state.lastSeenMs = at;
    if (within(state.lastSeenWrittenMs, at, SEEN_WRITE_MS)) return;
    state.lastSeenWrittenMs = at;
    try {
      await store.markSeen(workerId, new Date(at));
    } catch {
      // Only a signal: the next call writes it again.
      state.lastSeenWrittenMs = null;
    }
  }

  /** Tells the waiters in this process; true when there was one. */
  const resolveWaiters = (jobId: string, outcome: WorkerJobOutcome): boolean => {
    const waiters = state.waiters.get(jobId);
    if (!waiters) return false;
    state.waiters.delete(jobId);
    for (const resolve of waiters) resolve(outcome);
    return waiters.size > 0;
  };

  const wakeIdleClaims = () => {
    const claims = [...state.idleClaims];
    state.idleClaims.clear();
    for (const wake of claims) wake();
  };

  const expectedOf = (job: WorkerJob) => ({ status: job.status, attempts: job.attempts, updatedAt: job.updatedAt, workerId: job.workerId });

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

  /**
   * Ends a job, once. First the end is taken with a conditional write (the job gets this process's settling id and a
   * short lease), so of two ends at once (the reader's answer, the sweep, a wait that timed out, in this process or
   * another) only one goes on; the other finds the job changed and gives up without calling onEnd. Then onEnd; when it
   * throws, the job goes back as it was and the error goes up (the reader tries again, or the sweep). Only then the job
   * ends, its payload is dropped, a proposal's answer is kept for a waiter in another process, and waiters here hear it.
   */
  async function end(job: WorkerJob, outcome: WorkerJobOutcome): Promise<boolean> {
    const token = `${SETTLE_PREFIX}${randomUUID()}`;
    const takenAt = now();
    let before = job;
    const taken = await transition(job, (current) => {
      before = current;
      return {
        ...current,
        status: "claimed",
        workerId: token,
        leaseUntil: new Date(takenAt.getTime() + SETTLE_LEASE_MS).toISOString(),
        updatedAt: takenAt.toISOString(),
      };
    });
    if (!taken) return false;
    let settled: void | "settled";
    try {
      settled = await onEnd(before, outcome);
    } catch (error) {
      await store
        .update({ ...taken, status: before.status, workerId: before.workerId, leaseUntil: before.leaseUntil, updatedAt: now().toISOString() }, expectedOf(taken))
        .catch(() => null);
      throw error;
    }
    const automatic = isAutoProposal(job);
    const keep = outcome.ok && job.kind === "line_proposal" && !automatic;
    // Nobody waits for an automatic one: what onEnd did not file is shown to the owner as the proposed answer.
    const kept = outcome.ok && automatic && settled !== "settled" ? keptProposalOf(before, outcome.output) : null;
    const ended = await store.update(
      {
        ...taken,
        status: outcome.ok ? "done" : "failed",
        failure: outcome.ok ? null : outcome.failure,
        payload: null,
        result: keep && outcome.ok ? outcome.output : kept,
        workerId: before.workerId,
        leaseUntil: null,
        updatedAt: now().toISOString(),
      },
      expectedOf(taken),
    );
    if (!ended) return false;
    // Heard here: the answer need not wait in the store.
    if (resolveWaiters(job.id, outcome) && keep) await store.update({ ...ended, result: null }, expectedOf(ended)).catch(() => null);
    return true;
  }

  /** How an ended job ended, for a waiter. A proposal's answer is handed over once and leaves the store. */
  async function outcomeOf(job: WorkerJob): Promise<WorkerJobOutcome> {
    if (job.status !== "done") return { ok: false, failure: job.failure ?? "missing" };
    if (job.result === null || job.result === undefined) return { ok: false, failure: "missing" };
    const handed = await store.update({ ...job, result: null }, expectedOf(job));
    return handed ? { ok: true, output: job.result } : { ok: false, failure: "missing" };
  }

  async function sweepNowAndThen(): Promise<void> {
    const at = now().getTime();
    if (within(state.lastSweepMs, at, SWEEP_EVERY_MS)) return;
    state.lastSweepMs = at;
    await sweep();
  }

  async function requeue(job: WorkerJob, waitMs = 0): Promise<boolean> {
    const from = now();
    const at = from.toISOString();
    const queued = await transition(job, (current) => ({
      ...current,
      status: "queued",
      workerId: null,
      leaseUntil: waitMs > 0 ? new Date(from.getTime() + waitMs).toISOString() : null,
      progressPage: null,
      progressPages: null,
      updatedAt: at,
    }));
    if (queued) wakeIdleClaims();
    return queued !== null;
  }

  /** A failed attempt: back to the queue while attempts remain, otherwise the end with "attempts". */
  async function retryOrEnd(job: WorkerJob, waitMs = 0): Promise<boolean> {
    if (job.attempts < MAX_WORKER_ATTEMPTS) return requeue(job, waitMs);
    return end(job, { ok: false, failure: "attempts" });
  }

  async function held(jobId: string, workerId: string): Promise<WorkerJob | null> {
    const job = await store.find(jobId);
    if (!job || job.status !== "claimed" || job.workerId !== workerId) return null;
    if (job.leaseUntil === null || Date.parse(job.leaseUntil) <= now().getTime()) return null;
    return job;
  }

  /**
   * The job this worker still has, its lease run out or not: an answer a little late, after the PC slept or the network
   * dropped, is as good as any while nobody has given the job back or taken it.
   */
  async function stillWith(jobId: string, workerId: string): Promise<WorkerJob | null> {
    const job = await store.find(jobId);
    return job?.status === "claimed" && job.workerId === workerId ? job : null;
  }

  async function failHeld(job: WorkerJob, failure: WorkerFailure): Promise<boolean> {
    if (FINAL_FAILURES.includes(failure)) return end(job, { ok: false, failure });
    const asked = job.kind === "line_proposal" && !isAutoProposal(job);
    return retryOrEnd(job, PASSING_FAILURES.includes(failure) && !asked ? RETRY_AFTER_MS[Math.min(job.attempts, RETRY_AFTER_MS.length) - 1] : 0);
  }

  async function heardWithin(ms: number): Promise<boolean> {
    const at = now().getTime();
    if (state.lastSeenMs !== null && at - state.lastSeenMs < ms) return true;
    // Heard by another app process.
    const last = await store.lastSeen().catch(() => null);
    return last !== null && at - last.getTime() < ms;
  }

  async function sweep(): Promise<void> {
    const at = now().getTime();
    await store.dropResults(new Date(at - RESULT_KEEP_MS), new Date(at - AUTO_PROPOSAL_KEEP_MS)).catch(() => {});
    for (const job of await store.listStale(now())) {
      try {
        // Another end is being settled: it is that one's to finish.
        if (settling(job, at)) continue;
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

    // An enqueue in this process wakes the claim at once; one in another process is found at the next look (CLAIM_LOOK_MS).
    async claim({ workerId, kinds, waitMs }) {
      await seen(workerId);
      await sweepNowAndThen();
      let timedOut = waitMs <= 0;
      const deadline = cancellableSleep(Math.max(0, waitMs));
      void deadline.promise.then(() => {
        timedOut = true;
      });
      try {
        for (;;) {
          const job = await store.claimNext(kinds, workerId, now(), LEASE_MS);
          if (job) {
            await seen(workerId);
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
          await seen(workerId);
        }
      } finally {
        deadline.cancel();
      }
    },

    held,

    async heartbeat(jobId, workerId, progress) {
      await seen(workerId);
      const job = await stillWith(jobId, workerId);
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
      await seen(workerId);
      const job = await stillWith(jobId, workerId);
      if (!job) return "lease_lost";
      const parsed = outputSchemaFor(job.kind).safeParse(storable(output));
      if (!parsed.success) {
        return (await failHeld(job, "invalid_answer")) ? "invalid_output" : "lease_lost";
      }
      return (await end(job, { ok: true, output: parsed.data })) ? "ok" : "lease_lost";
    },

    async fail(jobId, workerId, failure) {
      await seen(workerId);
      const job = await stillWith(jobId, workerId);
      if (!job) return "lease_lost";
      return (await failHeld(job, failure)) ? "ok" : "lease_lost";
    },

    async cancel(kind, subjectId) {
      for (let tries = 0; tries < 3; tries += 1) {
        const job = await store.findActive(kind, subjectId);
        // Nothing to stop, or its end is being settled: the subject's own state (checked by onEnd) decides then.
        if (!job || settling(job, now().getTime())) return;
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
      if (!isActive(job)) return outcomeOf(job);
      return new Promise<WorkerJobOutcome>((resolve) => {
        let settled = false;
        const finish = (outcome: WorkerJobOutcome) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          clearInterval(poll);
          state.waiters.get(jobId)?.delete(waiter);
          resolve(outcome);
        };
        const waiter = (outcome: WorkerJobOutcome) => finish(outcome);
        // The job may end in another app process: its end is in the store.
        let looking = false;
        const poll = setInterval(() => {
          if (looking || settled) return;
          looking = true;
          void (async () => {
            const current = await store.find(jobId);
            if (settled) return;
            if (!current) finish({ ok: false, failure: "missing" });
            else if (!isActive(current)) finish(await outcomeOf(current));
          })()
            .catch(() => {})
            .finally(() => {
              looking = false;
            });
        }, waitPollMs);
        const timer = setTimeout(() => {
          clearInterval(poll);
          state.waiters.get(jobId)?.delete(waiter);
          const expired: WorkerJobOutcome = { ok: false, failure: "expired" };
          void (async (): Promise<WorkerJobOutcome> => {
            const current = await store.find(jobId);
            if (!current) return { ok: false, failure: "missing" };
            if (!isActive(current)) return outcomeOf(current);
            if (!settling(current, now().getTime()) && (await end(current, expired))) return expired;
            // Ended meanwhile by someone else: that end is the answer.
            const after = await store.find(jobId);
            return after && !isActive(after) ? outcomeOf(after) : expired;
          })()
            .catch(() => expired)
            .then(finish);
        }, timeoutMs);
        const waiters = state.waiters.get(jobId) ?? new Set();
        waiters.add(waiter);
        state.waiters.set(jobId, waiters);
      });
    },

    activeFor(kind, subjectId) {
      return store.findActive(kind, subjectId);
    },

    activeSubjects(kind, businessId) {
      return store.activeSubjects(kind, businessId, now());
    },

    autoProposals(businessId) {
      return store.autoProposals(businessId);
    },

    async forgetAutoProposals(businessId, subjectIds) {
      if (subjectIds.length > 0) await store.forgetAutoProposals(businessId, subjectIds);
    },

    activeJobs(kind, businessId) {
      return store.activeJobs(kind, businessId);
    },

    async aheadOf(job) {
      if (job.status !== "queued") return 0;
      return (await store.countAhead(now())).get(job.id) ?? 0;
    },

    async aheadOfAll(jobs) {
      if (!jobs.some((job) => job.status === "queued")) return new Map();
      const ahead = await store.countAhead(now());
      return new Map(jobs.map((job) => [job.id, ahead.get(job.id) ?? 0]));
    },

    online: () => heardWithin(ONLINE_WINDOW_MS),

    heardWithin,

    sweepNowAndThen,

    sweep,
  };
}
