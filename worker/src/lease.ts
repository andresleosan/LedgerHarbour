import { HEARTBEAT_MS, LEASE_MS, WORKER_MAX_PAGES } from "./contract.ts";
import type { ServerClient } from "./api-client.ts";
import type { JobContext } from "./types.ts";

/** The app gave the job to someone else: nothing is delivered. */
export class LeaseLostError extends Error {
  readonly name = "LeaseLostError";
  constructor() {
    super("lease lost");
  }
}
export interface LeaseOptions {
  heartbeatMs?: number;
  /** Aborts the work too, e.g. when the reader shuts down. */
  signal?: AbortSignal;
  now?(): number;
}
/** How often the clock is looked at, and the jump that means the PC slept meanwhile. */
export const LOOK_MS = 5_000;
export const SLEPT_MS = 30_000;
/** Tells, at each look, how long the PC slept since the last one; 0 when it did not. */
export function sleepWatch(now: () => number) {
  let last = now();
  return () => {
    const gap = now() - last;
    last += gap;
    return gap > SLEPT_MS ? gap : 0;
  };
}

export async function withLease<T>(
  client: ServerClient,
  jobId: string,
  extras: Pick<JobContext, "betweenSteps">,
  work: (ctx: JobContext) => Promise<T>,
  options: LeaseOptions = {},
): Promise<T> {
  const controller = new AbortController();
  const outer = options.signal;
  const forward = () => controller.abort(outer?.reason);
  if (outer?.aborted) forward();
  else outer?.addEventListener("abort", forward, { once: true });
  let progress: { page: number; pages: number } | undefined;
  let lost = false;
  let busy: Promise<void> | null = null;
  const now = options.now ?? Date.now;
  /** Last time the app said the job is still ours (or gave it to us). */
  let confirmed = now();
  const beat = () => {
    if (lost) return;
    busy ??= client
      .heartbeat(jobId, progress)
      .then((alive) => {
        if (alive) confirmed = now();
        else if (!lost) {
          lost = true;
          controller.abort(new LeaseLostError());
        }
      })
      // A network blip is not a lost lease: the next beat tries again.
      .catch(() => undefined)
      .finally(() => {
        busy = null;
      });
    return busy;
  };
  const timer = setInterval(() => void beat(), options.heartbeatMs ?? HEARTBEAT_MS);
  // After a sleep the job may be someone else's: asked at once, not at the next beat.
  const slept = sleepWatch(now);
  const watch = setInterval(() => void (slept() && beat()), LOOK_MS);
  const ctx: JobContext = {
    signal: controller.signal,
    progress(page, pages) {
      if (
        Number.isInteger(page) &&
        Number.isInteger(pages) &&
        page >= 1 &&
        page <= pages &&
        pages <= WORKER_MAX_PAGES
      )
        progress = { page, pages };
    },
    betweenSteps: () => extras.betweenSteps(),
  };
  try {
    const value = await work(ctx);
    // Nobody has confirmed it for longer than it lasts: asked before it is taken for good. Without an answer, the app
    // decides when the result arrives.
    if (now() - confirmed > LEASE_MS) await beat();
    if (lost) throw new LeaseLostError();
    return value;
  } catch (error) {
    if (lost) throw new LeaseLostError();
    throw error;
  } finally {
    clearInterval(timer);
    clearInterval(watch);
    outer?.removeEventListener("abort", forward);
  }
}
