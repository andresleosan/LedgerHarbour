import { expect, it, vi } from "vitest";
import {
  ContractMismatchError,
  ServerError,
  type ServerClient,
} from "../src/api-client.ts";
import type { ClaimedJob, ResultRequest, WorkerJobKind } from "../src/contract.ts";
import type { AuditDocument, AuditJob, AuditOutcome, AuditTrail, ReaderPair, ReaderRole } from "../src/double/types.ts";
import { checkDocuments } from "../src/documents/check.ts";
import { fitImage } from "../src/documents/image.ts";
import { loadPdf } from "../src/documents/pdf.ts";
import { DOCUMENTS_REST_MS, runLoop, type FinishedJob, type LoopDeps } from "../src/loop.ts";
import {
  LlmError,
  UnreadableDocumentError,
  type LogFields,
  type Pipelines,
} from "../src/types.ts";
import { rawPdf } from "./support/pdfs.ts";
import { blockedProgram, endsAtOnce } from "./support/processes.ts";

const proposalInput = {
  line: { date: "2025-01-01", description: "SYNTHETIC", amountPence: -100 },
  ownerText: "",
  options: [{ id: "c1", kind: "category" as const, label: "Synthetic" }],
  locale: "en" as const,
  privacy: "local" as const,
};
const proposalOutput = {
  optionId: "c1",
  reason: "synthetic",
  ruleText: "",
  source: "local" as const,
  externalPending: false,
};
const proposal = (id: string): ClaimedJob => ({
  id,
  kind: "line_proposal",
  attempt: 1,
  leaseMs: 120000,
  input: proposalInput,
});
const file = (id: string, kind: "invoice_read" | "statement_read"): ClaimedJob => ({
  id,
  kind,
  attempt: 1,
  leaseMs: 120000,
  input: { mimeType: "application/pdf" },
});
type Answer = ClaimedJob | null | Error;

function harness(
  options: {
    jobs?: Answer[];
    interactive?: Answer[];
    pipelines?: Partial<Pipelines>;
    paused?: boolean;
    ensureReady?: () => Promise<void>;
    maxSleeps?: number;
    input?: () => Promise<never>;
    models?: Partial<LoopDeps["models"]>;
    audit?: AuditTrail;
    result?: () => Promise<"ok" | "lease_lost" | "invalid_output">;
    now?: () => number;
    onSleep?: (ms: number) => void;
    documents?: LoopDeps["documents"];
  } = {},
) {
  const controller = new AbortController();
  const jobs = [...(options.jobs ?? [])];
  const interactive = [...(options.interactive ?? [])];
  const delivered: [string, ResultRequest][] = [];
  const sleeps: number[] = [];
  const events: [string, LogFields | undefined][] = [];
  const finished: FinishedJob[] = [];
  const claims: { kinds: readonly string[]; waitMs: number }[] = [];
  const client = {
    ping: vi.fn(async () => {}),
    claim: vi.fn(async (kinds: readonly string[], waitMs: number) => {
      claims.push({ kinds, waitMs });
      const next = (waitMs === 0 ? interactive : jobs).shift();
      if (next === undefined) {
        if (waitMs !== 0) controller.abort();
        return null;
      }
      if (next instanceof Error) throw next;
      return next;
    }),
    input: vi.fn(
      options.input ??
        (async () => ({
          bytes: new Uint8Array([37, 80, 68, 70]),
          mimeType: "application/pdf" as const,
        })),
    ),
    heartbeat: vi.fn(async () => true),
    result: vi.fn(async (id: string, body: ResultRequest) => {
      delivered.push([id, body]);
      return options.result ? options.result() : ("ok" as const);
    }),
  };
  const runtime = {
    ensureReady: vi.fn(options.ensureReady ?? (async () => {})),
    stop: vi.fn(async () => {}),
    readyKinds: (kinds: readonly WorkerJobKind[]) => [...kinds],
    sameModel: () => true,
    borrow: vi.fn(),
    prepare: vi.fn(async () => ({ modelId: "m", name: "pretend", fallback: null })),
    llmFor: () => ({ supportsImages: true, completeJson: async () => ({}) as never }),
    modelNameFor: () => "pretend",
    ...options.models,
  };
  const deps: LoopDeps = {
    client: client as unknown as ServerClient,
    pipelines: {
      line_proposal: async () => proposalOutput,
      invoice_read: async () => {
        throw new Error("not used");
      },
      statement_read: async () => {
        throw new Error("not used");
      },
      ...options.pipelines,
    } as Pipelines,
    models: runtime,
    audit: options.audit,
    onFinished: (job) => finished.push(job),
    log: {
      info: (event, fields) => events.push([event, fields]),
      warn: (event, fields) => events.push([event, fields]),
    },
    config: { kinds: ["line_proposal", "invoice_read", "statement_read"] },
    documents: options.documents,
    isPaused: () => options.paused ?? false,
    sleep: async (ms) => {
      sleeps.push(ms);
      options.onSleep?.(ms);
      if (sleeps.length >= (options.maxSleeps ?? 20)) controller.abort();
    },
    now: options.now ?? (() => 0),
  };
  return {
    run: () => runLoop(deps, controller.signal),
    controller,
    client,
    runtime,
    delivered,
    sleeps,
    events,
    claims,
    finished,
  };
}

it("runs a claimed job and delivers its output", async () => {
  const h = harness({ jobs: [proposal("p1")] });
  await h.run();
  expect(h.delivered).toEqual([["p1", { ok: true, output: proposalOutput }]]);
  expect(h.claims[0]).toEqual({
    kinds: ["line_proposal", "invoice_read", "statement_read"],
    waitMs: 25000,
  });
});
it("a paused reader claims nothing and unloads the model", async () => {
  const h = harness({ paused: true, maxSleeps: 3 });
  await h.run();
  expect(h.client.claim).not.toHaveBeenCalled();
  expect(h.runtime.ensureReady).not.toHaveBeenCalled();
  expect(h.runtime.stop).toHaveBeenCalledTimes(3);
  expect(h.sleeps).toEqual([5000, 5000, 5000]);
});
it("claims nothing while the model cannot start, and tries again every 30 s", async () => {
  let calls = 0;
  const h = harness({
    ensureReady: async () => {
      if (++calls <= 3) throw Object.assign(new Error("vram"), { reason: "vram" });
    },
  });
  h.client.claim.mockImplementationOnce(async () => {
    expect(calls).toBe(4);
    h.controller.abort();
    return null;
  });
  await h.run();
  expect(h.sleeps).toEqual([30000, 30000, 30000]);
  expect(h.client.claim).toHaveBeenCalledTimes(1);
  expect(h.events.filter(([e]) => e === "model_not_ready")).toEqual(
    Array(3).fill(["model_not_ready", { failure: "vram" }]),
  );
});
it("reports model_unavailable when the model dies during a job", async () => {
  const h = harness({
    jobs: [proposal("p1")],
    pipelines: {
      line_proposal: async () => {
        throw new LlmError("model_unavailable");
      },
    },
  });
  await h.run();
  expect(h.delivered).toEqual([
    ["p1", { ok: false, failure: "model_unavailable" }],
  ]);
  // The next round waits for the model before claiming again.
  expect(h.runtime.ensureReady).toHaveBeenCalledTimes(2);
});
it("serves a waiting proposal between two pages of a statement", async () => {
  const h = harness({
    jobs: [file("s1", "statement_read")],
    interactive: [proposal("p1")],
    pipelines: {
      statement_read: async (_file, { ctx }) => {
        ctx.progress(1, 2);
        await ctx.betweenSteps();
        ctx.progress(2, 2);
        return { synthetic: true } as never;
      },
    },
  });
  await h.run();
  expect(h.delivered.map(([id]) => id)).toEqual(["p1", "s1"]);
  expect(h.claims[1]).toEqual({
    kinds: ["line_proposal", "invoice_read"],
    waitMs: 0,
  });
});
it("maps an LlmError to its reason and an unreadable document to unreadable", async () => {
  const errors = [
    new LlmError("cut_off"),
    new UnreadableDocumentError(),
    new Error("secret detail"),
  ];
  const h = harness({
    jobs: [file("i1", "invoice_read"), file("i2", "invoice_read"), file("i3", "invoice_read")],
    pipelines: {
      invoice_read: async () => {
        throw errors.shift();
      },
    },
  });
  await h.run();
  expect(h.delivered).toEqual([
    ["i1", { ok: false, failure: "cut_off" }],
    ["i2", { ok: false, failure: "unreadable" }],
    ["i3", { ok: false, failure: "internal" }],
  ]);
  expect(JSON.stringify(h.events)).not.toContain("secret");
});
it("delivers nothing for a job whose lease was lost", async () => {
  const h = harness({
    jobs: [file("i1", "invoice_read")],
    input: async () => {
      throw new ServerError(409);
    },
  });
  await h.run();
  expect(h.delivered).toEqual([]);
  expect(h.events.some(([e]) => e === "lease_lost")).toBe(true);
});
it("keeps going after a network error, backing off up to 60 s", async () => {
  const h = harness({
    jobs: [...Array(8)].map(() => new TypeError("fetch failed")),
  });
  await h.run();
  expect(h.sleeps).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  expect(h.client.claim).toHaveBeenCalledTimes(9);
});
it("stops on a contract mismatch", async () => {
  const h = harness({ jobs: [new ContractMismatchError()] });
  await h.run();
  expect(h.controller.signal.aborted).toBe(false);
  expect(h.events.at(-1)?.[0]).toBe("contract_mismatch");
});
it("on shutdown aborts the running job and delivers internal", async () => {
  const h = harness({
    jobs: [proposal("p1")],
    pipelines: {
      line_proposal: (_input, { ctx }) =>
        new Promise((_, reject) => {
          ctx.signal.addEventListener("abort", () => reject(new LlmError("refused")));
          h.controller.abort();
        }),
    },
  });
  await h.run();
  expect(h.delivered).toEqual([["p1", { ok: false, failure: "internal" }]]);
  expect(h.client.claim).toHaveBeenCalledTimes(1);
});
it("retries a delivery that fails on the network", async () => {
  const h = harness({ jobs: [proposal("p1")] });
  h.client.result.mockRejectedValueOnce(new TypeError("fetch failed"));
  await h.run();
  expect(h.sleeps).toEqual([1000]);
  expect(h.delivered).toEqual([["p1", { ok: true, output: proposalOutput }]]);
});

it("an output the app would refuse (too large for the contract) is delivered as a failure, not posted", async () => {
  const line = { date: "2026-01-01", description: "D".repeat(500), amount: "1.00", balance: "1.00" };
  const huge = {
    bankName: "", accountNumber: "", periodStart: "", periodEnd: "", openingBalance: "", closingBalance: "",
    pages: Array.from({ length: 20 }, (_, i) => ({
      page: i + 1, openingBalance: "", closingBalance: "", lines: Array.from({ length: 500 }, () => line),
    })),
    warnings: [],
  };
  const h = harness({
    jobs: [file("s1", "statement_read")],
    pipelines: { statement_read: async () => huge },
  });
  await h.run();
  expect(h.delivered).toEqual([["s1", { ok: false, failure: "invalid_answer" }]]);
});

const twoPages: Partial<Pipelines> = {
  statement_read: async (_file, { ctx }) => {
    await ctx.betweenSteps();
    return { synthetic: true } as never;
  },
};
it("loads the model of the job under its lease, and a nested job borrows the one loaded", async () => {
  const h = harness({ jobs: [file("s1", "statement_read")], interactive: [proposal("p1")], pipelines: twoPages });
  await h.run();
  expect(h.runtime.prepare).toHaveBeenCalledTimes(1);
  expect(h.runtime.prepare).toHaveBeenCalledWith("statement_read", expect.any(AbortSignal));
  expect(h.runtime.borrow).toHaveBeenCalledTimes(1);
  expect(h.runtime.borrow).toHaveBeenCalledWith("line_proposal", "statement_read");
});
it("between pages only claims the kinds that use the loaded model", async () => {
  const h = harness({
    jobs: [file("s1", "statement_read")],
    pipelines: twoPages,
    models: { sameModel: (_a, b) => b === "invoice_read" },
  });
  await h.run();
  expect(h.claims[1]).toEqual({ kinds: ["invoice_read"], waitMs: 0 });
  const none = harness({ jobs: [file("s1", "statement_read")], pipelines: twoPages, models: { sameModel: () => false } });
  await none.run();
  expect(none.claims.every((c) => c.waitMs > 0)).toBe(true);
});
it("claims nothing while no kind has a model that loads", async () => {
  const h = harness({ jobs: [proposal("p1")], models: { readyKinds: () => [] }, maxSleeps: 2 });
  await h.run();
  expect(h.client.claim).not.toHaveBeenCalled();
  expect(h.sleeps).toEqual([30000, 30000]);
});
it("tells the history how each job ended", async () => {
  const ok = harness({ jobs: [proposal("p1")] });
  await ok.run();
  expect(ok.finished).toMatchObject([
    { jobId: "p1", attempt: 1, result: "ok", failure: null, model: "pretend", output: proposalOutput, input: proposalInput },
  ]);
  const failed = harness({ jobs: [file("i1", "invoice_read")] });
  await failed.run();
  expect(failed.finished).toMatchObject([{ jobId: "i1", result: "failed", failure: "internal", output: null, input: null }]);
  const refused = harness({ jobs: [proposal("p1")], result: async () => "lease_lost" });
  await refused.run();
  expect(refused.finished).toMatchObject([{ jobId: "p1", result: "not_delivered" }]);
  const model = harness({
    jobs: [proposal("p1")],
    models: { prepare: async () => { throw new LlmError("model_unavailable"); } },
  });
  await model.run();
  expect(model.finished).toMatchObject([{ result: "failed", failure: "model_unavailable" }]);
});

it("a document's privacy reaches its pipeline, and its names and scope stay out of the history and the log", async () => {
  const privacy = { privacy: "hybrid" as const, scope: "a1b2c3d4e5f60718", privateNames: ["Secret Person"] };
  const seen: unknown[] = [];
  const work = async (_file: unknown, _deps: unknown, input: unknown) => {
    seen.push(input);
    throw new UnreadableDocumentError();
  };
  const jobs = (["invoice_read", "statement_read"] as const).map((kind) => {
    const job = file(kind, kind);
    return { ...job, input: { ...job.input, ...privacy } } as ClaimedJob;
  });
  const h = harness({ jobs, pipelines: { invoice_read: work, statement_read: work } as Partial<Pipelines> });
  await h.run();
  expect(seen).toEqual(jobs.map((job) => job.input));
  expect(h.finished.map((job) => job.input)).toEqual([null, null]);
  expect(JSON.stringify([h.finished, h.events, h.delivered])).not.toMatch(/Secret Person|a1b2c3d4e5f60718/);
});

it("closes the audit of each job once, and names both models when two read it", async () => {
  const llm = { supportsImages: true, completeJson: async () => ({}) as never };
  const pair: ReaderPair = {
    nameOf: (role) => (role === "first" ? "one" : "two"),
    order: () => ["second", "first"],
    use: (_role, work) => work(llm),
  };
  const run = async (extra: Parameters<typeof harness>[0]) => {
    const seen = { jobs: [] as AuditJob[], files: [] as AuditDocument[], closed: [] as AuditOutcome[] };
    const h = harness({
      jobs: [file("i1", "invoice_read")],
      models: { readersFor: () => pair },
      audit: {
        open(job) {
          seen.jobs.push(job);
          return { step() {}, document: (f) => void seen.files.push(f), close: (o) => void seen.closed.push(o) };
        },
      },
      ...extra,
    });
    await h.run();
    return { h, seen };
  };
  const output = {
    fields: { supplier: "Synthetic", invoiceNumber: "1", invoiceDate: null, dueDate: null, subtotal: null, taxAmount: null, total: "2.00", currencyReference: "GBP" },
    supplierGstNumber: null,
    lines: [],
    textLayer: false,
    warnings: [],
    crossCheck: { readers: ["one", "two"], complete: true, choices: [{ field: "total", values: [{ value: "2.00", readers: [0] }, { value: "3.00", readers: [1] }] }] },
  };
  const good = await run({
    pipelines: {
      invoice_read: async (_file, { readers, audit }) => {
        expect(audit).toBeTruthy();
        for (const role of readers!.order()) await readers!.use(role, async () => undefined);
        return output as never;
      },
    },
  });
  expect(good.h.runtime.prepare).not.toHaveBeenCalled();
  expect(good.seen.jobs).toEqual([{ jobId: "i1", kind: "invoice_read", attempt: 1, privacy: "local", scope: null }]);
  expect(good.seen.files).toMatchObject([{ bytes: 4, mimeType: "application/pdf" }]);
  expect(good.seen.closed).toEqual([{ result: "ok", failure: null, forPerson: ["total"] }]);
  expect(good.h.finished[0].model).toBe("one + two");

  const bad = await run({ pipelines: { invoice_read: async () => Promise.reject(new LlmError("cut_off")) } });
  expect(bad.seen.closed).toEqual([{ result: "failed", failure: "cut_off", forPerson: [] }]);
  const lost = await run({ input: () => Promise.reject(new ServerError(409)) });
  expect(lost.seen.closed).toEqual([{ result: "not_delivered", failure: null, forPerson: [] }]);
});

/** A clock that moves only with the waits, and a network that is down for the first `down` ms. */
function outage(down: number) {
  let clock = 1_000_000;
  const until = clock + down;
  return {
    now: () => clock,
    onSleep: (ms: number) => void (clock += ms),
    maxSleeps: 200,
    up: () => clock >= until,
    result: async () => {
      if (clock < until) throw new TypeError("fetch failed");
      return "ok" as const;
    },
  };
}

it("a result outlives a network cut of three minutes, and is delivered once", async () => {
  const net = outage(180_000);
  const read = vi.fn(async () => proposalOutput);
  const down = Array.from({ length: 6 }, () => new TypeError("fetch failed"));
  const h = harness({ jobs: [proposal("p1"), ...down, proposal("p2")], ...net, pipelines: { line_proposal: read } });
  const accepted: string[] = [];
  h.client.result.mockImplementation(async (id) => (await net.result(), accepted.push(id), "ok"));
  await h.run();
  expect(read).toHaveBeenCalledTimes(2);
  expect(accepted).toEqual(["p1", "p2"]);
  expect(h.finished.map(({ jobId, result }) => [jobId, result])).toEqual([["p1", "ok"], ["p2", "ok"]]);
  expect(h.events.map(([event]) => event)).toEqual(expect.arrayContaining(["result_kept", "late_delivery"]));
});
it("a job the app gives back is answered with what was read, unless its file is another one", async () => {
  const invoice = {
    fields: { supplier: "Synthetic", invoiceNumber: "1", invoiceDate: null, dueDate: null, subtotal: null, taxAmount: null, total: "2.00", currencyReference: "GBP" },
    supplierGstNumber: null, lines: [], textLayer: false, warnings: [],
  };
  for (const [second, reads] of [[[37, 80], 1], [[37, 81], 2]] as const) {
    const net = outage(130_000);
    const read = vi.fn(async () => invoice as never);
    const files = [[37, 80], second];
    const h = harness({ jobs: [file("i1", "invoice_read"), file("i1", "invoice_read")], ...net, pipelines: { invoice_read: read } });
    h.client.result.mockImplementation(async () => net.result());
    h.client.input.mockImplementation(async () => ({ bytes: new Uint8Array(files.shift()!), mimeType: "application/pdf" as const }));
    await h.run();
    expect(read).toHaveBeenCalledTimes(reads);
    expect(h.finished.map(({ result }) => result)).toEqual(["not_delivered", "ok"]);
  }
});
it("a file the app cannot hand over ends there: the app has already closed the job", async () => {
  for (const status of [404, 422]) {
    const h = harness({ jobs: [file("i1", "invoice_read")], input: async () => Promise.reject(new ServerError(status)) });
    await h.run();
    expect(h.delivered).toEqual([]);
    expect(h.finished).toMatchObject([{ result: "failed", failure: "unreadable" }]);
  }
});
it("when job after job finds no engine, the queue is not spent on it", async () => {
  const h = harness({
    jobs: Array.from({ length: 5 }, (_, i) => proposal("p" + i)),
    pipelines: { line_proposal: async () => Promise.reject(new LlmError("model_unavailable")) },
    maxSleeps: 1000,
  });
  await h.run();
  const rests = h.events.filter(([event]) => event === "engine_resting").map(([, fields]) => fields?.ms);
  expect(rests).toEqual([30_000, 60_000, 120_000, 240_000]);
});
it("after the PC has slept, the engine is checked before the next job", async () => {
  let clock = 0;
  const doubt = vi.fn();
  const ensureReady = async () => {
    if (clock) expect(doubt).toHaveBeenCalledWith("check");
  };
  const h = harness({ jobs: [proposal("p1"), null], now: () => clock, models: { doubt }, ensureReady });
  h.client.claim.mockImplementationOnce(async () => {
    clock += 8 * 3600_000;
    return null;
  });
  await h.run();
  expect(doubt).toHaveBeenCalledTimes(1);
  expect(h.events).toContainEqual(["woke_up", { ms: 8 * 3600_000 }]);
});
it("a document that brings its process down is unreadable, whatever the pipeline makes of it", async () => {
  const huge = new Uint8Array([255, 216, 255, 217]);
  const h = harness({ jobs: [file("i1", "invoice_read")], pipelines: { invoice_read: async () => fitImage(huge) as never } });
  await h.run();
  expect(h.delivered).toEqual([["i1", { ok: false, failure: "unreadable" }]]);
});

/** A pair that notes who is on the card, and a pipeline that reads as the real one does: each model once, in its order. */
function cards() {
  const llm = { supportsImages: true, completeJson: async () => ({}) as never };
  const turns: string[] = [];
  let loaded: ReaderRole = "first";
  let using = 0;
  const pair: ReaderPair = {
    nameOf: (role) => role,
    order: () => (loaded === "first" ? ["first", "second"] : ["second", "first"]),
    async use(role, work) {
      expect(++using).toBe(1);
      if (role !== loaded) turns.push("-> " + role);
      loaded = role;
      try {
        return await work(llm);
      } finally {
        using--;
      }
    },
  };
  const invoice_read: Pipelines["invoice_read"] = async (_file, { readers, ctx }) => {
    for (const role of readers!.order())
      await readers!.use(role, async () => {
        turns.push(role);
        await new Promise((done) => setTimeout(done, 5));
      }, ctx.signal);
    throw new UnreadableDocumentError();
  };
  return { pair, turns, invoice_read };
}

it("reads up to three waiting invoices together: one change of model for all of them, and each is delivered", async () => {
  const { pair, turns, invoice_read } = cards();
  const h = harness({
    jobs: [file("i1", "invoice_read"), file("i4", "invoice_read")],
    interactive: [file("i2", "invoice_read"), file("i3", "invoice_read"), null, null, null, null],
    models: { readersFor: () => pair },
    pipelines: { invoice_read },
  });
  await h.run();
  expect(turns.slice(0, 7)).toEqual(["first", "first", "first", "-> second", "second", "second", "second"]);
  expect(h.delivered.map(([id]) => id).sort()).toEqual(["i1", "i2", "i3", "i4"]);
  // Never a fourth while three are held.
  expect(h.claims.slice(1, 3)).toEqual([{ kinds: ["invoice_read"], waitMs: 0 }, { kinds: ["invoice_read"], waitMs: 0 }]);
  expect(h.claims.slice(3, 6).map(({ kinds }) => kinds)).toEqual([["line_proposal"], ["line_proposal"], ["line_proposal"]]);
  expect(h.runtime.prepare).not.toHaveBeenCalled();
});

it("a person's question goes in between the invoices of a batch, and one that failed before is read alone", async () => {
  const { pair, invoice_read } = cards();
  // Asked with the first of the second model's turns just over: it does not wait for the others, nor for the batch.
  const asked = async (ownerText: string) => {
    const question = { ...proposal("p1"), input: { ...proposalInput, ownerText } } as ClaimedJob;
    const { pair, turns, invoice_read } = cards();
    const h = harness({
      jobs: [file("i1", "invoice_read")],
      interactive: [file("i2", "invoice_read"), file("i3", "invoice_read"), null, null, null, question],
      models: { readersFor: () => pair },
      pipelines: { invoice_read, line_proposal: async () => (turns.push("proposal"), proposalOutput) },
    });
    await h.run();
    expect(h.delivered.map(([id]) => id).sort()).toEqual(["i1", "i2", "i3", "p1"]);
    expect(h.runtime.borrow).toHaveBeenCalledWith("line_proposal", "invoice_read");
    return turns;
  };
  expect(await asked("paper for the printer")).toEqual([
    "first", "first", "first", "-> second", "second", "-> first", "proposal", "-> second", "second", "second",
  ]);
  // Nobody waits for the one of an imported line: the model does not change for it.
  expect(await asked("")).toEqual(["first", "first", "first", "-> second", "second", "second", "second", "-> first", "proposal"]);

  // The main reader does not load: nobody is asked for a question it could not answer.
  const { pair: broken } = cards();
  const second = broken.use;
  broken.use = async (role, work, signal) => (role === "first" ? Promise.reject(new LlmError("model_unavailable")) : second(role, work, signal));
  const down = harness({
    jobs: [file("i1", "invoice_read")],
    interactive: [null, proposal("p1")],
    models: { readersFor: () => broken },
    pipelines: {
      invoice_read: async (_file, { readers }) => {
        await readers!.use("first", async () => 0).catch(() => 0);
        await readers!.use("second", async () => 0);
        return {} as never;
      },
    },
  });
  await down.run();
  expect(down.claims.filter(({ kinds, waitMs }) => waitMs === 0 && kinds.includes("line_proposal"))).toEqual([]);

  const again = harness({
    jobs: [{ ...file("i1", "invoice_read"), attempt: 2 }],
    interactive: [file("i2", "invoice_read")],
    models: { readersFor: () => pair },
    pipelines: { invoice_read },
  });
  await again.run();
  expect(again.delivered.map(([id]) => id)).toEqual(["i1"]);
});

it("an invoice of a batch whose lease is lost while it waits its turn leaves the others alone", async () => {
  const { pair, invoice_read } = cards();
  const h = harness({
    jobs: [file("i1", "invoice_read")],
    interactive: [file("i2", "invoice_read")],
    models: { readersFor: () => pair },
    pipelines: { invoice_read: async (read, deps) => (h.client.input.mock.calls.length > 1 ? invoice_read(read, { ...deps, ctx: { ...deps.ctx, signal: AbortSignal.abort(new ServerError(409)) } }) : invoice_read(read, deps)) },
  });
  await h.run();
  expect(h.delivered.length).toBeLessThan(2);
  expect(h.finished.map(({ result }) => result).sort()).toContain("not_delivered");
});

const paper = rawPdf("BT /F 12 Tf 40 700 Td (Invoice 2026-001 of 01/08/2026 for invented goods, total 1234.50 pounds) Tj ET");
/** Three invoices opened for real, with `program` instead of Node once `from` of them are done and until a rest has gone by. */
async function withProgram(program: string, from: number) {
  const node = process.execPath;
  const told: (string | null)[] = [];
  let opened = 0;
  let rested = 0;
  let takenWhileBlocked = 0;
  if (from === 0) process.execPath = program;
  const h = harness({
    jobs: ["i1", "i2", "i3"].map((id) => file(id, "invoice_read")),
    input: (async () => ({ bytes: paper, mimeType: "application/pdf" })) as never,
    maxSleeps: 200,
    documents: { check: checkDocuments, told: (code) => told.push(code) },
    onSleep(ms) {
      if (!rested) takenWhileBlocked = h.claims.length;
      if ((rested += ms) < DOCUMENTS_REST_MS) return;
      expect(h.claims.length).toBe(takenWhileBlocked);
      process.execPath = node;
    },
    pipelines: {
      invoice_read: async (input) => {
        if (++opened === from) process.execPath = program;
        await loadPdf(input.bytes);
        throw new LlmError("invalid_answer");
      },
    },
  });
  try {
    await h.run();
  } finally {
    process.execPath = node;
  }
  return { ...h, told, failures: h.delivered.map(([id, body]) => [id, body.ok || body.failure]) };
}
it.each([
  ["refuses to start it", blockedProgram, /^(EPERM|EACCES)$/],
  ["does not find it", () => "no-such-program", /^ENOENT$/],
  ["closes it as it starts", endsAtOnce, /^ended$/],
])("when Windows %s, no document is taken until they can be opened again", async (_name, program, code) => {
  const { told, failures, sleeps } = await withProgram(program(), 0);
  expect(told).toEqual([expect.stringMatching(code), null]);
  expect(sleeps.reduce((a, b) => a + b, 0)).toBe(DOCUMENTS_REST_MS);
  expect(failures).toEqual([["i1", "invalid_answer"], ["i2", "invalid_answer"], ["i3", "invalid_answer"]]);
}, 60_000);
it("when the process that opens documents is blocked in the middle of the work, one job goes back and the rest wait", async () => {
  const { told, failures, events } = await withProgram(blockedProgram(), 1);
  expect(failures).toEqual([["i1", "invalid_answer"], ["i2", "internal"], ["i3", "invalid_answer"]]);
  expect(told).toEqual([null, expect.stringMatching(/^(EPERM|EACCES)$/), expect.stringMatching(/^(EPERM|EACCES)$/), null]);
  expect(events).toContainEqual(["documents_blocked", { jobId: "i2", failure: expect.stringMatching(/^(EPERM|EACCES)$/) }]);
}, 60_000);
