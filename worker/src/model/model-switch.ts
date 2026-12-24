// Which model does each kind of job, and which one is on the card right now.
//
// Only one model fits on the card, so everything that starts or stops an engine
// goes through one queue: the old engine is gone before the new one starts.
// Choosing only writes down a wish; engines move between jobs, when the loop
// calls ensureReady() or prepare().
import { join, resolve } from "node:path";
import { readFile, mkdir } from "node:fs/promises";
import { z } from "zod";
import { WORKER_JOB_KINDS, type WorkerJobKind } from "../contract.ts";
import { nodeEgressFs, writeAtomic } from "../egress/fs.ts";
import type { ChooseError, ModelChooser, ModelTest, ModelsView } from "../panel/types.ts";
import type { ReaderPair, ReaderRole } from "../double/types.ts";
import { LlmError, type LlmClient, type Logger, type ReaderConfig, type RoleConfig } from "../types.ts";
import { configuredModel, scanCatalog, type CatalogModel, type ModelSettings } from "./catalog.ts";
import { partsOf } from "./fingerprints.ts";
import { expandHome } from "./llama-server.ts";
import { RuntimeError, type LocalRuntime, type RuntimeFailure } from "./runtime.ts";

export const MODELS_FILE = "modelos.json";
/** Waits between the tries of a test that found the card busy; after the last one the test fails. */
export const TEST_RETRY_MS = [60_000, 120_000, 300_000, 600_000];
/** How long a model that would not load is left alone. */
export const REST_MS = 5 * 60_000;
/** Loads in a row that may measure too slow before a tested model counts as failed. */
const MAX_SLOW = 3;
const MAX_TESTS_KEPT = 100;

const IMAGE_KINDS: readonly WorkerJobKind[] = ["invoice_read", "statement_read"];
/** What to load when nothing is: the app waits least for a proposal, then for an invoice. */
const LOAD_ORDER: readonly WorkerJobKind[] = ["line_proposal", "invoice_read", "statement_read"];
/** About the card or the old engine at that moment, not about the model. */
const PASSING: readonly RuntimeFailure[] = ["vram", "vram_unknown", "unload"];

const FAILURES = [
  "vram", "vram_unknown", "server", "not_loopback", "load", "model_mismatch", "probe", "slow", "unload", "engine",
] as const satisfies readonly RuntimeFailure[];
const modelId = z.string().regex(/^m-[0-9a-f]{16}$/);
const fileSchema = z.strictObject({
  schema: z.literal("lh-reader-models/1"),
  /** Null: the model of config.json. */
  choices: z.partialRecord(
    z.enum(WORKER_JOB_KINDS),
    z.strictObject({ modelId: modelId.nullable(), pendingModelId: modelId.nullable() }),
  ),
  tests: z.record(
    modelId,
    z.discriminatedUnion("state", [
      z.strictObject({ state: z.literal("ok"), at: z.iso.datetime(), tokensPerSecond: z.number().nonnegative().nullable() }),
      z.strictObject({ state: z.literal("failed"), at: z.iso.datetime(), reason: z.enum(FAILURES) }),
    ]),
  ),
});
type Saved = z.infer<typeof fileSchema>;
type Finished = Saved["tests"][string];

/** The reader is stopping or was paused: the engine work in hand was given up. */
export class SwitchStoppedError extends Error {
  readonly name = "SwitchStoppedError";
  readonly reason = "stopped";
}

export interface Prepared {
  /** Model really loaded for the job. */
  modelId: string;
  name: string;
  /** Why the chosen model is not the one used; null when it is. */
  fallback: RuntimeFailure | null;
}
export interface ModelSwitch extends LocalRuntime, ModelChooser {
  /**
   * Between jobs, before claiming: runs a waiting test, then leaves a model
   * loaded (the one already there while some kind of job uses it).
   */
  ensureReady(signal?: AbortSignal): Promise<void>;
  /**
   * Loads the model of this kind of job, or the default one when it will not
   * load. Throws LlmError("model_unavailable") when neither does.
   */
  prepare(kind: WorkerJobKind, signal?: AbortSignal): Promise<Prepared>;
  /**
   * Whether a job of kind `b` can run inside a prepared job of kind `a` with the
   * model that is already loaded.
   */
  sameModel(a: WorkerJobKind, b: WorkerJobKind): boolean;
  /** Ties `kind` to the model prepared for `within`, for a job nested in it. Never moves an engine. */
  borrow(kind: WorkerJobKind, within: WorkerJobKind): void;
  /**
   * Client for the model prepared for this kind. It is tied to that model: if
   * another one is loaded later, its requests fail instead of reaching it.
   */
  llmFor(kind: WorkerJobKind): LlmClient;
  /** Name of the model prepared for this kind, or of the one it would use. */
  modelNameFor(kind: WorkerJobKind): string;
  /** The kinds worth claiming now: not those whose model would not load a moment ago. */
  readyKinds(kinds: readonly WorkerJobKind[]): WorkerJobKind[];
  /**
   * The two readers of a job of this kind, or null when one model does it alone. Nothing is loaded until one is used,
   * and the first one is the model chosen for that kind at this moment.
   */
  readersFor(kind: WorkerJobKind): ReaderPair | null;
  /** The models in use, or waiting to be, with all their files: what has to be the same as yesterday. */
  inUse(): { name: string; files: string[] }[];
  /** This file is another one now: whoever uses it goes through its test again before it reads anything. */
  changed(file: string): void;
  /** Kinds that can start with the second reader, while it is still on the card: claiming one saves a change of model. */
  secondCanStart(): WorkerJobKind[];
}

export interface ModelSwitchOptions {
  config: Pick<ReaderConfig, "runtime" | "roles" | "kinds" | "dataDir">;
  makeRuntime(settings: ModelSettings): LocalRuntime;
  /** The second reader of invoices; without it, or without a managed llama-server, one model reads. */
  second?: ModelSettings | null;
  makeLlm(role: RoleConfig, runtime: LocalRuntime): LlmClient;
  log: Logger;
  now?: () => number;
  /** Told about the files of each model that has just loaded and answered. */
  onLoaded?(files: string[]): void;
  /** Lists the models; the default looks in the usual folders. */
  scan?: () => Promise<CatalogModel[]>;
}

export function createModelSwitch(options: ModelSwitchOptions): ModelSwitch {
  const { runtime } = options.config;
  return runtime.manage && runtime.engine === "llama-server" && runtime.llamaServer
    ? managedSwitch(options)
    : singleRuntime(options);
}

/** Settles with `work`, or rejects as soon as `signal` aborts; `work` goes on by itself. */
function orAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  return new Promise<T>((done, fail) => {
    const stop = () => fail(signal.reason ?? new SwitchStoppedError());
    signal.addEventListener("abort", stop, { once: true });
    work.then(done, fail).finally(() => signal.removeEventListener("abort", stop));
    if (signal.aborted) stop();
  });
}
/** Every file of a model. */
function filesOf({ runtime, roles }: ModelSettings): string[] {
  const server = runtime.llamaServer;
  if (!server) return [];
  return [...partsOf(expandHome(server.model)), ...(server.mmproj && roles.reader.images ? [expandHome(server.mmproj)] : [])];
}
const reasonOf = (error: unknown): RuntimeFailure => (error instanceof RuntimeError ? error.reason : "server");

/** LM Studio, or an engine somebody else runs: one model for everything, as always. */
function singleRuntime({ config, makeRuntime, makeLlm }: ModelSwitchOptions): ModelSwitch {
  const settings: ModelSettings = { runtime: config.runtime, roles: config.roles };
  const model = configuredModel(settings);
  const runtime = makeRuntime(settings);
  const llm = makeLlm(config.roles.reader, runtime);
  return {
    identifier: runtime.identifier,
    state: () => runtime.state(),
    reason: () => runtime.reason(),
    device: () => runtime.device(),
    doubt: (how) => runtime.doubt?.(how),
    tokensPerSecond: () => runtime.tokensPerSecond(),
    endpoint: () => runtime.endpoint(),
    ensureReady: () => runtime.ensureReady(),
    stop: () => runtime.stop(),
    prepare: async () => ({ modelId: model.id, name: model.name, fallback: null }),
    sameModel: () => true,
    borrow: () => undefined,
    llmFor: () => llm,
    modelNameFor: () => model.name,
    readyKinds: (kinds) => [...kinds],
    readersFor: () => null,
    secondCanStart: () => [],
    inUse: () => [],
    changed: () => undefined,
    view: async () => ({
      models: [
        { id: model.id, name: model.name, source: model.source, sizeMb: model.sizeMb, images: model.images, isDefault: true, test: { state: "none" } },
      ],
      choices: config.kinds.map((kind) => ({ kind, modelId: model.id, pendingModelId: null })),
      loadedId: runtime.state() === "ready" ? model.id : null,
    }),
    choose: async () => "not_managed",
    rescan: async () => undefined,
  };
}

function managedSwitch(options: ModelSwitchOptions): ModelSwitch {
  const { config, log } = options;
  const now = options.now ?? Date.now;
  const settings: ModelSettings = { runtime: config.runtime, roles: config.roles };
  const scan = options.scan ?? (() => scanCatalog(settings));
  const file = join(config.dataDir, MODELS_FILE);

  let models: CatalogModel[] = [configuredModel(settings)];
  const main = () => models[0];
  /** Never listed nor chosen on the page: it only reads after (or before) the chosen one. */
  const second: CatalogModel | null = options.second
    ? { ...configuredModel(options.second), isDefault: false, source: "config.json" }
    : null;
  const byId = (id: string | null | undefined) => (id ? models.find((m) => m.id === id) : undefined);

  const choices = new Map<WorkerJobKind, { modelId: string | null; pendingModelId: string | null }>();
  const tests = new Map<string, Finished>();
  /** Tests that found the card busy: tries so far and when the next one may run. */
  const retries = new Map<string, { tries: number; at: number }>();
  /** Models that would not load a moment ago. An entry stays until the model loads. */
  const resting = new Map<string, { until: number; slow: number }>();
  let testing: string | null = null;

  const mainRuntime = options.makeRuntime(settings);
  const runtimes = new Map<string, LocalRuntime>();
  /** The only engine that may be running; set before it starts, cleared once it is gone. */
  let engine: { model: CatalogModel; runtime: LocalRuntime } | null = null;
  /** An engine is being stopped or started: nobody may send requests. */
  let moving = false;
  let failure: RuntimeFailure | null = null;
  /** Model tied to each kind by its last prepare. */
  const bound = new Map<WorkerJobKind, CatalogModel>();

  // ------------------------------------------------------------- choices

  const choiceOf = (kind: WorkerJobKind) => choices.get(kind) ?? { modelId: null, pendingModelId: null };
  const suits = (model: CatalogModel, kind: WorkerJobKind) => model.isDefault || model.images || !IMAGE_KINDS.includes(kind);
  /** The chosen model, or the default when it is gone from the disk or no longer reads images. */
  function chosen(kind: WorkerJobKind) {
    const model = byId(choiceOf(kind).modelId);
    return model && suits(model, kind) ? model : main();
  }
  function pending(kind: WorkerJobKind) {
    const model = byId(choiceOf(kind).pendingModelId);
    return model && suits(model, kind) ? model : null;
  }
  const isResting = (model: CatalogModel) => (resting.get(model.id)?.until ?? 0) > now();
  /** The model a job of this kind would use right now. */
  function target(kind: WorkerJobKind) {
    const model = chosen(kind);
    return isResting(model) ? main() : model;
  }
  const onCard = (model: CatalogModel) => !moving && engine?.model.id === model.id && engine.runtime.state() === "ready";
  const inUse = (model: CatalogModel) => config.kinds.some((kind) => target(kind).id === model.id);

  // ---------------------------------------------------------------- file

  let writes: Promise<void> = Promise.resolve();
  function save() {
    writes = writes.then(async () => {
      const kept = [...tests].sort((a, b) => b[1].at.localeCompare(a[1].at)).slice(0, MAX_TESTS_KEPT);
      const body: Saved = { schema: "lh-reader-models/1", choices: Object.fromEntries(choices), tests: Object.fromEntries(kept) };
      try {
        await mkdir(config.dataDir, { recursive: true, mode: 0o700 });
        await writeAtomic(nodeEgressFs, `${file}.${process.pid}.tmp`, file, JSON.stringify(fileSchema.parse(body), null, 2) + "\n");
      } catch {
        log.warn("models_write_failed");
      }
    });
    return writes;
  }
  async function load() {
    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") log.warn("models_file_invalid");
      return;
    }
    try {
      const saved = fileSchema.parse(JSON.parse(text));
      for (const kind of WORKER_JOB_KINDS) {
        const choice = saved.choices[kind];
        if (choice) choices.set(kind, choice);
      }
      for (const [id, test] of Object.entries(saved.tests)) tests.set(id, test);
    } catch {
      log.warn("models_file_invalid");
    }
  }
  async function look() {
    try {
      const found = await scan();
      const first = found.find((m) => m.isDefault);
      if (!first) throw new Error("no default model");
      models = [first, ...found.filter((m) => m !== first)];
    } catch {
      log.warn("models_scan_failed");
      return;
    }
    // Settings may have changed; the engine in use keeps its own runtime.
    runtimes.clear();
  }
  let opened: Promise<void> | null = null;
  const open = () => (opened ??= load().then(look));

  // ------------------------------------------------------------- engines

  let tail: Promise<unknown> = Promise.resolve();
  /** One engine operation at a time, in order. */
  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = tail.then(work, work);
    tail = run.catch(() => undefined);
    return run;
  }
  let stops = 0;
  /** Throws once the caller gave up or stop() was called after the operation was asked for. */
  function gateFor(signal?: AbortSignal) {
    const asked = stops;
    return () => {
      signal?.throwIfAborted();
      if (stops !== asked) throw new SwitchStoppedError();
    };
  }
  type Gate = ReturnType<typeof gateFor>;

  function runtimeOf(model: CatalogModel) {
    if (model.isDefault) return mainRuntime;
    let own = runtimes.get(model.id);
    if (!own) runtimes.set(model.id, (own = options.makeRuntime(model.settings)));
    return own;
  }
  /** Leaves this model loaded and answering, with the previous engine gone first. */
  async function bring(model: CatalogModel, gate: Gate) {
    gate();
    const started = now();
    const change = engine?.model.id !== model.id;
    const fresh = change || engine?.runtime.state() !== "ready";
    moving = fresh;
    try {
      if (engine && change) {
        await engine.runtime.stop();
        engine = null;
        gate();
      }
      engine ??= { model, runtime: runtimeOf(model) };
      const own = engine.runtime;
      try {
        await own.ensureReady();
      } catch (error) {
        // Forgotten only once it is really gone; otherwise the next move stops it first.
        await own.stop().then(
          () => {
            engine = null;
            runtimes.delete(model.id);
          },
          () => undefined,
        );
        throw error;
      }
      resting.delete(model.id);
      if (fresh) {
        if (model !== second) {
          tests.set(model.id, { state: "ok", at: new Date(now()).toISOString(), tokensPerSecond: own.tokensPerSecond() });
          void save();
        }
        options.onLoaded?.(filesOf(model.settings));
        if (change) log.info("model_switched", { status: model.id, ms: now() - started });
      }
    } finally {
      moving = false;
    }
  }
  function rest(model: CatalogModel, reason: RuntimeFailure) {
    const slow = (resting.get(model.id)?.slow ?? 0) + (reason === "slow" ? 1 : 0);
    resting.set(model.id, { until: now() + REST_MS, slow });
    return slow;
  }
  /** The model failed by itself: whoever had chosen it goes back to what was in use. */
  function reject(model: CatalogModel, reason: RuntimeFailure) {
    tests.set(model.id, { state: "failed", at: new Date(now()).toISOString(), reason });
    retries.delete(model.id);
    resting.delete(model.id);
    for (const [kind, choice] of choices)
      choices.set(kind, {
        modelId: choice.modelId === model.id ? null : choice.modelId,
        pendingModelId: choice.pendingModelId === model.id ? null : choice.pendingModelId,
      });
    log.warn("model_rejected", { status: model.id, failure: reason });
    void save();
  }
  const gaveUp = (error: unknown, gate: Gate) => {
    if (error instanceof SwitchStoppedError) return true;
    try {
      gate();
      return false;
    } catch {
      return true;
    }
  };
  /** `bring`, with the default model as the way out. Says which one is loaded and why. */
  async function bringOrDefault(model: CatalogModel, gate: Gate, kind?: WorkerJobKind) {
    let first: RuntimeFailure;
    try {
      await bring(model, gate);
      return { model, fallback: null };
    } catch (error) {
      if (gaveUp(error, gate)) throw error;
      first = reasonOf(error);
      const slow = rest(model, first);
      if (model.isDefault) throw error;
      const instead = main();
      try {
        await bring(instead, gate);
      } catch (second) {
        // Nothing loads: the cause is not this model, so it is not marked as bad.
        if (!gaveUp(second, gate)) rest(instead, reasonOf(second));
        throw second;
      }
      if (!PASSING.includes(first) && (first !== "slow" || slow >= MAX_SLOW)) reject(model, first);
      log.warn("model_fallback", { ...(kind ? { kind } : {}), failure: first, status: instead.id });
      return { model: instead, fallback: first };
    }
  }

  /** Runs one waiting test, if any is due. */
  async function runTest(gate: Gate) {
    const model = config.kinds
      .map((kind) => pending(kind))
      .find((m) => m !== null && (retries.get(m.id)?.at ?? 0) <= now());
    if (!model) return;
    testing = model.id;
    log.info("model_test", { status: model.id });
    try {
      await bring(model, gate);
    } catch (error) {
      if (gaveUp(error, gate)) throw error; // Still waiting: it runs the next time.
      const reason = reasonOf(error);
      const tries = (retries.get(model.id)?.tries ?? 0) + 1;
      if (PASSING.includes(reason) && tries <= TEST_RETRY_MS.length) {
        retries.set(model.id, { tries, at: now() + TEST_RETRY_MS[tries - 1] });
        log.warn("model_test_postponed", { status: model.id, failure: reason, attempt: tries });
      } else reject(model, reason);
      return;
    } finally {
      testing = null;
    }
    retries.delete(model.id);
    for (const [kind, choice] of choices)
      if (choice.pendingModelId === model.id) choices.set(kind, { modelId: model.id, pendingModelId: null });
    void save();
  }
  /** What to load when the model on the card serves nobody (or there is none). */
  const preferred = () =>
    LOAD_ORDER.filter((kind) => config.kinds.includes(kind))
      .map((kind) => target(kind))
      .find((model) => !isResting(model)) ?? main();

  async function settle(gate: Gate) {
    await open();
    gate();
    await runTest(gate);
    const rested = resting.get(main().id);
    // The default model is tried again here, not with a job in hand.
    const retryMain = rested !== undefined && rested.until <= now() && inUse(main());
    const want = retryMain ? main() : engine && inUse(engine.model) ? engine.model : preferred();
    try {
      await bringOrDefault(want, gate);
    } catch (error) {
      if (gaveUp(error, gate)) throw error;
      const other = preferred();
      if (other.isDefault || other.id === want.id) throw error;
      await bring(other, gate);
    }
  }

  // --------------------------------------------------------------- client

  const clientFor = (model: CatalogModel): LlmClient => ({
    supportsImages: model.settings.roles.reader.images,
    completeJson(request) {
      // Checked in the same turn in which the client takes the address and key.
      if (moving || engine?.model.id !== model.id || engine.runtime.state() !== "ready")
        return Promise.reject(new LlmError("model_unavailable"));
      return options.makeLlm(model.settings.roles.reader, engine.runtime).completeJson(request);
    },
  });

  /** The second reader, or why not. A failed load leaves it alone for a while, so the first is not unloaded in vain. */
  async function bringSecond(model: CatalogModel, gate: Gate) {
    if (isResting(model)) throw new RuntimeError("load");
    try {
      await bring(model, gate);
    } catch (error) {
      if (!gaveUp(error, gate)) {
        rest(model, reasonOf(error));
        log.warn("second_reader_failed", { failure: reasonOf(error) });
      }
      throw error;
    }
  }
  function readersFor(kind: WorkerJobKind): ReaderPair | null {
    if (!second || kind !== "invoice_read") return null;
    const other = second;
    bound.set(kind, target(kind));
    const first = () => bound.get(kind)!;
    return {
      nameOf: (role) => (role === "first" ? first() : other).name,
      order: () => (onCard(other) ? ["second", "first"] : ["first", "second"]),
      async use<T>(role: ReaderRole, work: (llm: LlmClient) => Promise<T>, signal?: AbortSignal) {
        const gate = gateFor(signal);
        const model = await orAbort(
          exclusive(async () => {
            try {
              if (role === "second") {
                await bringSecond(other, gate);
                return other;
              }
              const loaded = (await bringOrDefault(first(), gate, kind)).model;
              failure = null;
              bound.set(kind, loaded);
              return loaded;
            } catch (error) {
              if (role === "first" && !gaveUp(error, gate)) failure = reasonOf(error);
              signal?.throwIfAborted();
              throw new LlmError("model_unavailable");
            }
          }),
          signal,
        );
        return work(clientFor(model));
      },
    };
  }

  function testOf(id: string): ModelTest {
    if (testing === id) return { state: "running" };
    if (config.kinds.some((kind) => pending(kind)?.id === id)) return { state: "queued" };
    return tests.get(id) ?? { state: "none" };
  }

  return {
    identifier: mainRuntime.identifier,
    state: () => (moving ? "starting" : (engine?.runtime.state() ?? "stopped")),
    // While an engine starts, what it is waiting for.
    reason: () => failure ?? (moving ? (engine?.runtime.reason() ?? null) : null),
    device: () => (moving ? null : (engine?.runtime.device() ?? null)),
    doubt: (how) => engine?.runtime.doubt?.(how),
    tokensPerSecond: () => engine?.runtime.tokensPerSecond() ?? null,
    endpoint: () => (engine?.runtime ?? mainRuntime).endpoint(),

    ensureReady(signal) {
      const gate = gateFor(signal);
      return orAbort(
        exclusive(async () => {
          try {
            await settle(gate);
            failure = null;
          } catch (error) {
            if (!gaveUp(error, gate)) failure = reasonOf(error);
            throw error;
          }
        }),
        signal,
      );
    },
    stop() {
      stops++;
      return exclusive(async () => {
        try {
          if (!engine) return;
          moving = true;
          await engine.runtime.stop();
          engine = null;
        } finally {
          moving = false;
          // The reader may exit right after this: a test result is not lost.
          await writes;
        }
      });
    },
    prepare(kind, signal) {
      const gate = gateFor(signal);
      return orAbort(
        exclusive(async () => {
          await open();
          try {
            const { model, fallback } = await bringOrDefault(target(kind), gate, kind);
            failure = null;
            bound.set(kind, model);
            return { modelId: model.id, name: model.name, fallback };
          } catch (error) {
            if (!gaveUp(error, gate)) failure = reasonOf(error);
            signal?.throwIfAborted();
            throw new LlmError("model_unavailable");
          }
        }),
        signal,
      );
    },
    sameModel: (a, b) => (bound.get(a) ?? target(a)).id === target(b).id,
    borrow(kind, within) {
      bound.set(kind, bound.get(within) ?? target(within));
    },
    llmFor: (kind) => clientFor(bound.get(kind) ?? target(kind)),
    modelNameFor: (kind) => (bound.get(kind) ?? target(kind)).name,
    readyKinds: (kinds) =>
      kinds.filter((kind) => {
        // Another model has the default as its way out; the default has none, so its
        // jobs wait until ensureReady has loaded it again.
        const model = target(kind);
        return engine?.model.id === model.id || !model.isDefault || !resting.has(model.id);
      }),
    readersFor,
    secondCanStart: () =>
      second && onCard(second) && config.kinds.includes("invoice_read") && !resting.has(target("invoice_read").id) ? ["invoice_read"] : [],

    inUse() {
      const used = [main(), second, ...config.kinds.flatMap((kind) => [chosen(kind), pending(kind)])].filter((model) => model !== null);
      return [...new Set(used)].map((model) => ({ name: model.name, files: filesOf(model.settings) }));
    },
    changed(file) {
      const holds = (model: CatalogModel) => filesOf(model.settings).some((own) => resolve(own) === resolve(file));
      for (const { id, isDefault } of models.filter(holds)) {
        tests.delete(id);
        retries.delete(id);
        if (isDefault) continue;
        for (const [kind, choice] of choices) if (choice.modelId === id) choices.set(kind, { modelId: null, pendingModelId: choice.pendingModelId ?? id });
      }
      if (engine && holds(engine.model)) engine.runtime.doubt?.("reload");
      void save();
    },

    async view(): Promise<ModelsView> {
      await open();
      return {
        models: models.map((m) => ({
          id: m.id,
          name: m.name,
          source: m.source,
          sizeMb: m.sizeMb,
          images: m.images,
          isDefault: m.isDefault,
          test: testOf(m.id),
        })),
        choices: config.kinds.map((kind) => ({
          kind,
          modelId: chosen(kind).id,
          pendingModelId: pending(kind)?.id ?? null,
        })),
        loadedId: !moving && engine?.runtime.state() === "ready" ? (byId(engine.model.id)?.id ?? null) : null,
      };
    },
    async choose(kind, id): Promise<ChooseError | null> {
      await open();
      const model = byId(id);
      if (!model) return "unknown_model";
      if (!suits(model, kind)) return "needs_images";
      if (model.isDefault) choices.set(kind, { modelId: null, pendingModelId: null });
      else if (chosen(kind).id === id || tests.get(id)?.state === "ok") {
        choices.set(kind, { modelId: id, pendingModelId: null });
        resting.delete(id);
      } else {
        choices.set(kind, { modelId: choiceOf(kind).modelId, pendingModelId: id });
        retries.delete(id);
      }
      await save();
      return null;
    },
    async rescan() {
      await open();
      await look();
    },
  };
}
