import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { CatalogModel, ModelSettings } from "../src/model/catalog.ts";
import { createModelSwitch, MODELS_FILE, REST_MS, TEST_RETRY_MS } from "../src/model/model-switch.ts";
import { RuntimeError, type LocalRuntime, type RuntimeFailure } from "../src/model/runtime.ts";
import type { LlmRequest, LogFields } from "../src/types.ts";

let dir: string;
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), "lh-switch-"))));
const opened: ReturnType<typeof createModelSwitch>[] = [];
afterEach(async () => {
  // stop() waits for the file being written; one test leaves an engine that will not stop.
  await Promise.allSettled(opened.splice(0).map((s) => s.stop()));
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const settings = (name: string, images: boolean): ModelSettings => ({
  runtime: {
    manage: true, engine: "llama-server", command: "lms", args: [], healthUrl: "http://127.0.0.1:1/", minFreeVramMb: 0,
    allowCpu: false, gpuOffload: { partial: 1, full: 1 }, minTokensPerSecond: 0, startTimeoutSeconds: 1,
    llamaServer: { executable: "x", libraryDirs: [], model: name + ".gguf", contextLength: 8192, expertLayers: 0, vramBaseMb: 1, vramPerLayerMb: 1, vramMarginMb: 0 },
  },
  roles: { reader: { baseUrl: "http://127.0.0.1:1/v1", model: "reader", images, extraBody: {}, thinkingLowBody: {} } },
});
const entry = (name: string, digit: string, images = true, isDefault = false): CatalogModel => ({
  id: "m-" + digit.repeat(16), name, source: "LM Studio", sizeMb: 1, images, isDefault, settings: settings(name, images),
});
const QWEN = entry("qwen", "a", true, true);
const GEMMA = entry("gemma", "b");
const TEXT = entry("text", "c", false);
const request = { system: "", user: "", schema: {}, parse: { parse: (v: unknown) => v }, maxTokens: 1 } as LlmRequest<unknown>;

function setup() {
  let clock = Date.parse("2026-12-21T10:00:00Z");
  const alive = new Set<string>();
  const trace: string[] = [];
  const served: string[] = [];
  const events: [string, LogFields | undefined][] = [];
  /** Failures each model gives, in order; the last one repeats. An empty list means it loads. */
  const failures: Record<string, RuntimeFailure[]> = {};
  const holds: Record<string, Promise<void>> = {};
  const stuck = new Set<string>();
  const world: { models: CatalogModel[]; second: ModelSettings | null } = { models: [QWEN, GEMMA, TEXT], second: null };
  const makeRuntime = (s: ModelSettings): LocalRuntime => {
    const name = s.runtime.llamaServer!.model.replace(".gguf", "");
    let state: "stopped" | "starting" | "ready" = "stopped";
    return {
      identifier: "reader",
      state: () => state,
      reason: () => null,
      device: () => (state === "ready" ? "gpu" : null),
      tokensPerSecond: () => (state === "ready" ? 42 : null),
      endpoint: () => ({ baseUrl: "http://127.0.0.1:1/v1", apiKey: name }),
      async ensureReady() {
        if (state === "ready") return;
        state = "starting";
        alive.add(name);
        trace.push("start " + name);
        // The rule everything rests on.
        if (alive.size > 1) throw new Error("two engines at once");
        await holds[name];
        const list = failures[name] ?? [];
        const reason = list.length > 1 ? list.shift() : list[0];
        if (reason) {
          alive.delete(name);
          state = "stopped";
          throw new RuntimeError(reason);
        }
        state = "ready";
      },
      async stop() {
        if (stuck.has(name)) throw new RuntimeError("unload");
        if (alive.delete(name)) trace.push("stop " + name);
        state = "stopped";
      },
    };
  };
  const open = () => {
    const made = createModelSwitch({
      config: { ...settings("qwen", true), kinds: ["line_proposal", "invoice_read", "statement_read"], dataDir: dir },
      makeRuntime,
      makeLlm: (role, runtime) => ({
        supportsImages: role.images,
        completeJson: async <T>() => {
          served.push(String(runtime.endpoint().apiKey));
          return {} as T;
        },
      }),
      log: { info: (e, f) => events.push([e, f]), warn: (e, f) => events.push([e, f]) },
      now: () => clock,
      scan: async () => world.models,
      second: world.second,
    });
    opened.push(made);
    return made;
  };
  return { open, alive, trace, served, events, failures, holds, stuck, world, tick: (ms: number) => void (clock += ms) };
}
const testOf = async (s: ReturnType<ReturnType<typeof setup>["open"]>, id: string) => (await s.view()).models.find((m) => m.id === id)!.test;
const choiceOf = async (s: ReturnType<ReturnType<typeof setup>["open"]>, kind: string) => (await s.view()).choices.find((c) => c.kind === kind)!;
const saved = async () => JSON.parse(await readFile(join(dir, MODELS_FILE), "utf8"));
function deferred() {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((done) => (open = done));
  return { promise, open };
}
/** Tests GEMMA and leaves it chosen for proposals. */
async function withGemma(w: ReturnType<typeof setup>) {
  const s = w.open();
  await s.choose("line_proposal", GEMMA.id);
  await s.ensureReady();
  w.trace.length = 0;
  return s;
}

it("a chosen model whose file is another one is tested again, and the default does its work meanwhile", async () => {
  const w = setup();
  const s = await withGemma(w);
  expect(s.inUse().map(({ name }) => name)).toEqual(["qwen", "gemma"]);
  const file = s.inUse()[1].files[0];
  s.changed("other.gguf");
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: GEMMA.id, pendingModelId: null });
  s.changed(file);
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: QWEN.id, pendingModelId: GEMMA.id });
  expect(await testOf(s, GEMMA.id)).toEqual({ state: "queued" });
  // The new file does not load: the reader goes on with the default model.
  w.failures.gemma = ["load"];
  await s.stop();
  await s.ensureReady();
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "failed" });
  expect(await s.prepare("line_proposal")).toMatchObject({ modelId: QWEN.id });
});

it("uses the configured model until something else is chosen, and refuses bad choices", async () => {
  const w = setup();
  const s = w.open();
  await s.ensureReady();
  expect(w.trace).toEqual(["start qwen"]);
  expect(s.state()).toBe("ready");
  expect((await s.view()).loadedId).toBe(QWEN.id);
  expect(await s.choose("line_proposal", "m-ffffffffffffffff")).toBe("unknown_model");
  expect(await s.choose("invoice_read", TEXT.id)).toBe("needs_images");
  expect(await s.choose("statement_read", TEXT.id)).toBe("needs_images");
  expect(await s.choose("line_proposal", TEXT.id)).toBeNull();
  expect(await testOf(s, TEXT.id)).toEqual({ state: "queued" });
});

it("tests a new choice before using it, and keeps the previous one meanwhile", async () => {
  const w = setup();
  const s = w.open();
  await s.ensureReady();
  await s.choose("line_proposal", GEMMA.id);
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: QWEN.id, pendingModelId: GEMMA.id });
  // A job before the test still runs on the previous model.
  expect((await s.prepare("line_proposal")).modelId).toBe(QWEN.id);
  expect(w.trace).toEqual(["start qwen"]);
  const hold = deferred();
  w.holds.gemma = hold.promise;
  const ready = s.ensureReady();
  await expect.poll(() => w.trace.at(-1)).toBe("start gemma");
  expect(await testOf(s, GEMMA.id)).toEqual({ state: "running" });
  expect(s.state()).toBe("starting");
  hold.open();
  await ready;
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: GEMMA.id, pendingModelId: null });
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "ok", tokensPerSecond: 42 });
  // Still useful for proposals: it stays, and nothing moves again.
  await s.ensureReady();
  expect(w.trace).toEqual(["start qwen", "stop qwen", "start gemma"]);
});

it("keeps the previous model when the test fails, and loads it again", async () => {
  const w = setup();
  const s = w.open();
  w.failures.gemma = ["load"];
  await s.choose("invoice_read", GEMMA.id);
  await s.ensureReady();
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "failed", reason: "load" });
  expect(await choiceOf(s, "invoice_read")).toMatchObject({ modelId: QWEN.id, pendingModelId: null });
  expect((await s.view()).loadedId).toBe(QWEN.id);
  await s.ensureReady();
  expect(w.trace.filter((t) => t === "start gemma")).toHaveLength(1);
});

it("retries a test that finds the card busy a few times, not in a loop", async () => {
  const w = setup();
  const s = w.open();
  w.failures.gemma = ["vram"];
  await s.choose("line_proposal", GEMMA.id);
  const tries = () => w.trace.filter((t) => t === "start gemma").length;
  await s.ensureReady();
  await s.ensureReady();
  expect(tries()).toBe(1);
  expect(await testOf(s, GEMMA.id)).toEqual({ state: "queued" });
  for (const wait of TEST_RETRY_MS) {
    w.tick(wait);
    await s.ensureReady();
    await s.ensureReady();
  }
  expect(tries()).toBe(1 + TEST_RETRY_MS.length);
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "failed", reason: "vram" });
  w.tick(REST_MS * 10);
  await s.ensureReady();
  expect(tries()).toBe(1 + TEST_RETRY_MS.length);
  // Choosing it again is a new test.
  w.failures.gemma = [];
  await s.choose("line_proposal", GEMMA.id);
  await s.ensureReady();
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: GEMMA.id });
});

it("switches for each kind, one engine at a time, even when asked at once", async () => {
  const w = setup();
  const s = await withGemma(w);
  const results = await Promise.all([s.prepare("statement_read"), s.prepare("line_proposal"), s.ensureReady(), s.prepare("invoice_read")]);
  expect(results.map((r) => r?.name)).toEqual(["qwen", "gemma", undefined, "qwen"]);
  expect(w.trace).toEqual(["stop gemma", "start qwen", "stop qwen", "start gemma", "stop gemma", "start qwen"]);
  expect(w.alive).toEqual(new Set(["qwen"]));
  expect(w.events.some(([, f]) => JSON.stringify(f ?? {}).includes(".gguf"))).toBe(false);
});

it("never sends a request to a model other than the one prepared", async () => {
  const w = setup();
  const s = await withGemma(w);
  await s.prepare("line_proposal");
  const proposals = s.llmFor("line_proposal");
  await proposals.completeJson(request);
  const hold = deferred();
  w.holds.qwen = hold.promise;
  const moving = s.prepare("statement_read");
  await expect.poll(() => w.trace.at(-1)).toBe("start qwen");
  await expect(proposals.completeJson(request)).rejects.toMatchObject({ reason: "model_unavailable" });
  hold.open();
  await moving;
  await expect(proposals.completeJson(request)).rejects.toMatchObject({ reason: "model_unavailable" });
  await s.llmFor("statement_read").completeJson(request);
  await s.stop();
  await expect(s.llmFor("statement_read").completeJson(request)).rejects.toMatchObject({ reason: "model_unavailable" });
  expect(w.served).toEqual(["gemma", "qwen"]);
});

it("falls back to the default when the chosen model breaks, and says so", async () => {
  const w = setup();
  const s = await withGemma(w);
  await s.prepare("statement_read");
  w.failures.gemma = ["load"];
  expect(await s.prepare("line_proposal")).toEqual({ modelId: QWEN.id, name: "qwen", fallback: "load" });
  expect(s.modelNameFor("line_proposal")).toBe("qwen");
  await s.llmFor("line_proposal").completeJson(request);
  expect(w.served).toEqual(["qwen"]);
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "failed", reason: "load" });
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: QWEN.id, pendingModelId: null });
  expect(w.events).toContainEqual(["model_fallback", { kind: "line_proposal", failure: "load", status: QWEN.id }]);
});

it("does not blame a tested model for a busy card: it rests, then is used again", async () => {
  const w = setup();
  const s = await withGemma(w);
  await s.prepare("statement_read");
  w.failures.gemma = ["vram"];
  expect((await s.prepare("line_proposal")).fallback).toBe("vram");
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "ok" });
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: GEMMA.id });
  w.trace.length = 0;
  expect(await s.prepare("line_proposal")).toMatchObject({ name: "qwen", fallback: null });
  expect(w.trace).toEqual([]);
  w.failures.gemma = [];
  w.tick(REST_MS);
  expect(s.readyKinds(["line_proposal"])).toEqual(["line_proposal"]);
  expect((await s.prepare("line_proposal")).name).toBe("gemma");
});

it("blames nobody when nothing loads, and does not claim for a default model that will not load", async () => {
  const w = setup();
  const s = await withGemma(w);
  await s.prepare("statement_read");
  w.failures.gemma = ["engine"];
  w.failures.qwen = ["vram"];
  await expect(s.prepare("line_proposal")).rejects.toMatchObject({ reason: "model_unavailable" });
  expect(s.reason()).toBe("vram");
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "ok" });
  await expect(s.ensureReady()).rejects.toMatchObject({ reason: "vram" });
  // The small model fits again, the default one does not: only its jobs are claimed.
  w.failures.gemma = [];
  w.tick(REST_MS);
  await s.ensureReady();
  expect((await s.view()).loadedId).toBe(GEMMA.id);
  const all = ["line_proposal", "invoice_read", "statement_read"] as const;
  expect(s.readyKinds(all)).toEqual(["line_proposal"]);
  w.failures.qwen = [];
  w.tick(REST_MS);
  await s.ensureReady();
  expect((await s.view()).loadedId).toBe(QWEN.id);
  expect(s.readyKinds(all)).toEqual(all);
});

it("nests a job only when no switch is needed, and choosing during a job moves nothing", async () => {
  const w = setup();
  const s = await withGemma(w);
  await s.prepare("statement_read");
  expect(s.sameModel("statement_read", "invoice_read")).toBe(true);
  expect(s.sameModel("statement_read", "line_proposal")).toBe(false);
  const reading = s.llmFor("statement_read");
  w.trace.length = 0;
  // Already tested, so the choice is active at once, for the next job.
  await s.choose("invoice_read", GEMMA.id);
  await s.choose("statement_read", GEMMA.id);
  expect(s.sameModel("statement_read", "invoice_read")).toBe(false);
  await reading.completeJson(request);
  // Claimed just before the choice: it runs on the model that is loaded.
  s.borrow("invoice_read", "statement_read");
  await s.llmFor("invoice_read").completeJson(request);
  expect(s.modelNameFor("invoice_read")).toBe("qwen");
  expect(w.served).toEqual(["qwen", "qwen"]);
  expect(w.trace).toEqual([]);
  // Nobody uses the default any more: the change is made before the next job.
  await s.ensureReady();
  expect(w.trace).toEqual(["stop qwen", "start gemma"]);
});

it("stop during a switch leaves nothing running and no fallback is started", async () => {
  const w = setup();
  const s = await withGemma(w);
  await s.prepare("statement_read");
  w.trace.length = 0;
  const hold = deferred();
  w.holds.gemma = hold.promise;
  w.failures.gemma = ["load"];
  const job = expect(s.prepare("line_proposal")).rejects.toMatchObject({ reason: "model_unavailable" });
  await expect.poll(() => w.trace.at(-1)).toBe("start gemma");
  const stopped = s.stop();
  hold.open();
  await job;
  await stopped;
  expect(w.trace).toEqual(["stop qwen", "start gemma"]);
  expect(w.alive.size).toBe(0);
  expect(s.state()).toBe("stopped");
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "ok" });
});

it("a lost lease lets go of the job at once and the engine work still ends in order", async () => {
  const w = setup();
  const s = await withGemma(w);
  const hold = deferred();
  w.holds.qwen = hold.promise;
  const lease = new AbortController();
  const job = s.prepare("statement_read", lease.signal);
  await expect.poll(() => w.trace.at(-1)).toBe("start qwen");
  const lost = new Error("lease lost");
  lease.abort(lost);
  await expect(job).rejects.toBe(lost);
  hold.open();
  await s.ensureReady();
  expect(w.trace).toEqual(["stop gemma", "start qwen"]);
  await expect(s.prepare("line_proposal", lease.signal)).rejects.toBe(lost);
  expect(w.alive).toEqual(new Set(["qwen"]));
});

it("a test interrupted by stop waits for the next time", async () => {
  const w = setup();
  const s = w.open();
  await s.ensureReady();
  await s.choose("line_proposal", GEMMA.id);
  const hold = deferred();
  w.holds.gemma = hold.promise;
  w.failures.gemma = ["load", "vram"];
  const ready = expect(s.ensureReady()).rejects.toBeInstanceOf(Error);
  await expect.poll(() => w.trace.at(-1)).toBe("start gemma");
  const stopped = s.stop();
  hold.open();
  await ready;
  await stopped;
  expect(await testOf(s, GEMMA.id)).toEqual({ state: "queued" });
  expect(w.alive.size).toBe(0);
});

it("does not start another engine while the old one cannot be stopped", async () => {
  const w = setup();
  const s = await withGemma(w);
  w.stuck.add("gemma");
  await expect(s.prepare("statement_read")).rejects.toMatchObject({ reason: "model_unavailable" });
  expect(w.trace).toEqual([]);
  await s.ensureReady();
  await s.prepare("line_proposal");
  expect(w.alive).toEqual(new Set(["gemma"]));
  w.stuck.clear();
  await s.stop();
  expect(w.alive.size).toBe(0);
});

it("remembers choices and tests, and shows the default while a chosen model is missing", async () => {
  const w = setup();
  const first = await withGemma(w);
  await first.choose("invoice_read", GEMMA.id);
  await first.stop();
  expect((await saved()).choices.invoice_read).toEqual({ modelId: GEMMA.id, pendingModelId: null });
  expect(await readdir(dir)).toEqual([MODELS_FILE]);
  const s = w.open();
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: GEMMA.id });
  expect(await testOf(s, GEMMA.id)).toMatchObject({ state: "ok" });
  w.world.models = [QWEN];
  await s.rescan();
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: QWEN.id, pendingModelId: null });
  expect((await s.prepare("line_proposal")).name).toBe("qwen");
  w.world.models = [QWEN, GEMMA];
  await s.rescan();
  expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: GEMMA.id });
});

it("a pending test survives a restart; a damaged file means the defaults", async () => {
  const w = setup();
  await w.open().choose("line_proposal", GEMMA.id);
  const again = w.open();
  expect(await testOf(again, GEMMA.id)).toEqual({ state: "queued" });
  for (const text of ["{ not json", JSON.stringify({ schema: "lh-reader-models/1", choices: {}, tests: {}, extra: 1 })]) {
    await writeFile(join(dir, MODELS_FILE), text);
    const s = w.open();
    expect(await choiceOf(s, "line_proposal")).toMatchObject({ modelId: QWEN.id, pendingModelId: null });
    expect(w.events.at(-1)?.[0]).toBe("models_file_invalid");
    await s.ensureReady();
    await s.stop();
  }
});

it("leaves an engine it does not manage exactly as it was", async () => {
  const calls: string[] = [];
  const own = settings("own", true);
  own.runtime.manage = false;
  const s = createModelSwitch({
    config: { ...own, kinds: ["invoice_read"], dataDir: dir },
    makeRuntime: () => ({
      identifier: "own",
      state: () => "ready",
      reason: () => null,
      device: () => null,
      tokensPerSecond: () => null,
      endpoint: () => ({ baseUrl: "http://127.0.0.1:1/v1", apiKey: null }),
      ensureReady: async () => void calls.push("ready"),
      stop: async () => void calls.push("stop"),
    }),
    makeLlm: (role) => ({ supportsImages: role.images, completeJson: async <T>() => ({}) as T }),
    log: { info: () => undefined, warn: () => undefined },
  });
  await s.ensureReady();
  const { models, choices } = await s.view();
  expect(models).toHaveLength(1);
  expect(await s.choose("invoice_read", models[0].id)).toBe("not_managed");
  expect(choices).toEqual([{ kind: "invoice_read", modelId: models[0].id, pendingModelId: null }]);
  expect((await s.prepare("invoice_read")).fallback).toBeNull();
  expect(s.sameModel("statement_read", "invoice_read")).toBe(true);
  await s.stop();
  expect(calls).toEqual(["ready", "stop"]);
  expect(await readdir(dir)).toEqual([]);
});

it("loads the two readers of an invoice in turn, starts with the one on the card, and goes on without the second", async () => {
  const w = setup();
  w.world.second = settings("muse", true);
  const s = w.open();
  await s.ensureReady();
  const pair = s.readersFor("invoice_read")!;
  expect(s.readersFor("statement_read")).toBeNull();
  expect(pair.order()).toEqual(["first", "second"]);
  await pair.use("first", (llm) => llm.completeJson(request));
  await pair.use("second", (llm) => llm.completeJson(request));
  expect(w.served).toEqual(["qwen", "muse"]);
  expect(pair.order()).toEqual(["second", "first"]);
  expect(s.secondCanStart()).toEqual(["invoice_read"]);
  expect((await s.view()).models.map((m) => m.name)).not.toContain("muse");
  await s.ensureReady();
  expect(w.trace).toEqual(["start qwen", "stop qwen", "start muse", "stop muse", "start qwen"]);

  w.failures.muse = ["vram"];
  await expect(pair.use("second", async () => 1)).rejects.toMatchObject({ reason: "model_unavailable" });
  expect(await pair.use("first", async () => 1)).toBe(1);
  w.trace.length = 0;
  // Left alone for a while: the first one is not taken off the card for nothing.
  await expect(pair.use("second", async () => 1)).rejects.toMatchObject({ reason: "model_unavailable" });
  expect(w.trace).toEqual([]);
  await pair.use("first", async () => 1);
  w.tick(REST_MS + 1);
  w.failures.muse = [];
  await pair.use("second", async () => 1);
  await s.stop();
  expect([...w.alive]).toEqual([]);
});
