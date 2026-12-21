import { HEARTBEAT_MS, WORKER_MAX_PAGES } from "./contract.ts";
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
  let busy = false;
  const timer = setInterval(() => {
    if (busy || lost) return;
    busy = true;
    client
      .heartbeat(jobId, progress)
      .then((alive) => {
        if (!alive && !lost) {
          lost = true;
          controller.abort(new LeaseLostError());
        }
      })
      // A network blip is not a lost lease: the next beat tries again.
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  }, options.heartbeatMs ?? HEARTBEAT_MS);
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
    if (lost) throw new LeaseLostError();
    return value;
  } catch (error) {
    if (lost) throw new LeaseLostError();
    throw error;
  } finally {
    clearInterval(timer);
    outer?.removeEventListener("abort", forward);
  }
}
