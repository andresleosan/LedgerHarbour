import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ServerClient } from "../src/api-client.ts";
import { LeaseLostError, withLease } from "../src/lease.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function client(alive: () => Promise<boolean>) {
  return {
    heartbeat: vi.fn(alive),
  } as unknown as ServerClient & { heartbeat: ReturnType<typeof vi.fn> };
}
const extras = { betweenSteps: async () => {} };

it("renews the lease every 30 s with the last page", async () => {
  const c = client(async () => true);
  const done = withLease(c, "job-1", extras, async (ctx) => {
    ctx.progress(1, 3);
    await vi.advanceTimersByTimeAsync(30_000);
    ctx.progress(2, 3);
    ctx.progress(9, 3); // ignored: outside the contract
    await vi.advanceTimersByTimeAsync(30_000);
    return "read";
  });
  expect(await done).toBe("read");
  await vi.advanceTimersByTimeAsync(60_000);
  expect(c.heartbeat.mock.calls).toEqual([
    ["job-1", { page: 1, pages: 3 }],
    ["job-1", { page: 2, pages: 3 }],
  ]);
});
it("aborts the work when the lease is lost", async () => {
  const c = client(async () => false);
  const done = withLease(c, "job-1", extras, (ctx) =>
    new Promise((_, reject) =>
      ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason)),
    ),
  );
  const check = expect(done).rejects.toBeInstanceOf(LeaseLostError);
  await vi.advanceTimersByTimeAsync(30_000);
  await check;
});
it("a network error on a heartbeat does not abort the work", async () => {
  const c = client(async () => {
    throw new TypeError("net");
  });
  const done = withLease(c, "job-1", extras, async (ctx) => {
    await vi.advanceTimersByTimeAsync(60_000);
    return ctx.signal.aborted;
  });
  expect(await done).toBe(false);
  expect(c.heartbeat).toHaveBeenCalledTimes(2);
});
it("stops renewing when the work throws", async () => {
  const c = client(async () => true);
  await expect(
    withLease(c, "job-1", extras, async () => {
      throw new Error("boom");
    }),
  ).rejects.toThrow("boom");
  await vi.advanceTimersByTimeAsync(120_000);
  expect(c.heartbeat).not.toHaveBeenCalled();
});
it("an outer abort reaches the work", async () => {
  const c = client(async () => true);
  const outer = new AbortController();
  const done = withLease(
    c,
    "job-1",
    extras,
    async (ctx) => {
      outer.abort();
      return ctx.signal.aborted;
    },
    { signal: outer.signal },
  );
  expect(await done).toBe(true);
});
it("after a sleep longer than the lease, asks before going on and before taking the work for good", async () => {
  let ours = true;
  const c = client(async () => ours);
  let clock = 0;
  const options = { now: () => clock + Date.now() };
  const kept = withLease(c, "job-1", extras, async () => {
    clock += 3 * 3600_000;
    return "read";
  }, options);
  expect(await kept).toBe("read");
  expect(c.heartbeat).toHaveBeenCalledTimes(1);
  ours = false;
  const given = withLease(c, "job-2", extras, async () => {
    clock += 3 * 3600_000;
    return "read";
  }, options);
  await expect(given).rejects.toBeInstanceOf(LeaseLostError);
  // In the middle of the work: within seconds of waking up, not at the next beat.
  const middle = withLease(c, "job-3", extras, (ctx) => new Promise((_, reject) => ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason))), options);
  const check = expect(middle).rejects.toBeInstanceOf(LeaseLostError);
  clock += 3 * 3600_000;
  await vi.advanceTimersByTimeAsync(5_000);
  await check;
});
