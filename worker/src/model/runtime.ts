import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  Logger,
  ManagedRuntimeConfig,
  ModelRuntime,
  RoleConfig,
} from "../types.ts";

export type RuntimeFailure =
  | "vram"
  | "vram_unknown"
  | "server"
  | "not_loopback"
  | "load"
  | "model_mismatch"
  | "probe"
  | "slow"
  | "unload"
  /** The engine program or the model files are missing, or the engine would not start. */
  | "engine";
export class RuntimeError extends Error {
  readonly name = "RuntimeError";
  constructor(readonly reason: RuntimeFailure) {
    super(reason);
  }
}
/** Runs a program without a window and resolves with its standard output. */
export type Exec = (
  file: string,
  args: string[],
  timeoutMs: number,
) => Promise<string>;
/** A program left running: its exit code (null when killed) and a way to end it. */
export interface Running {
  exited: Promise<number | null>;
  kill(): void;
}
/** Starts a program without a window; its output is drained and dropped. */
export type Launch = (file: string, args: string[]) => Running;
export interface RuntimeTools {
  lms: string;
  nvidiaSmi: string;
  powershell: string;
}
export interface RuntimeDeps {
  exec: Exec;
  launch: Launch;
  fetch: typeof fetch;
  log: Logger;
  now(): number;
  sleep(ms: number): Promise<void>;
  tools: RuntimeTools;
  randomId?(): string;
}
export interface RuntimeOptions {
  /** A short inference measures speed before the model counts as ready. Default true. */
  probe?: boolean;
}
export type RuntimeDevice = "gpu" | "gpu_partial" | "cpu";
/** Where the client talks to the model. The key is never logged. */
export interface RuntimeEndpoint {
  baseUrl: string;
  apiKey: string | null;
}
export interface LocalRuntime extends ModelRuntime {
  /** The model name to send: our own LM Studio instance, or the configured model. */
  readonly identifier: string;
  /** Why the model is not ready, or null. No document content. */
  reason(): RuntimeFailure | null;
  /** Where the loaded model really runs, from the card's memory before and after loading. */
  device(): RuntimeDevice | null;
  /** Speed of the last test inference, or null. */
  tokensPerSecond(): number | null;
  /**
   * Something says the engine may not be well, although it answers that it is. The next ensureReady() starts it again
   * ("restart": a request failed) or first asks it for a token ("check": the PC slept). Null: it answered since.
   * "reload": its files are others now, so it is started again whatever it answers meanwhile.
   */
  doubt?(how: "check" | "restart" | "reload" | null): void;
  /** Address and key for the model requests; fixed for LM Studio, per start for llama-server. */
  endpoint(): RuntimeEndpoint;
}

const COMMAND_MS = 60_000;
const HEALTH_MS = 5_000;
/** How often LM Studio's list is read while our instance loads. */
const POLL_MS = 2_000;
/** Longest single readiness request; a load that is still running just keeps it waiting. */
const READY_PING_MS = 30_000;
/** After a load that measured too slow, no new load is tried for this long. */
const SLOW_COOLDOWN_MS = 5 * 60_000;
/** Card memory our instance must take to count as running on the card. */
const GPU_MIN_MB = 1024;
const LOOPBACK = new Set(["127.0.0.1", "::1"]);

export const execHidden: Exec = (file, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
    });
    child.stderr.resume();
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
      if (out.length > 1 << 20) child.kill();
    });
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolve(out) : reject(new Error(`exit ${code}`)),
    );
  });

/**
 * `lms load` draws a progress bar on its output for as long as it runs, so both
 * outputs are drained and dropped. lms starts no child of its own: killing it
 * leaves nothing behind (the model itself lives in LM Studio's service).
 */
export const launchHidden: Launch = (file, args) => {
  let child;
  try {
    child = spawn(file, args, { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  } catch {
    // Windows refused on the spot (EPERM): the same as one that ends at once.
    return { exited: Promise.resolve(-1), kill: () => undefined };
  }
  child.stdout.resume();
  child.stderr.resume();
  const exited = new Promise<number | null>((resolve) => {
    child.on("error", () => resolve(-1));
    child.on("close", (code) => resolve(code));
  });
  return {
    exited,
    kill() {
      if (child.exitCode === null && child.signalCode === null) child.kill();
    },
  };
};

/** `command: "lms"` means the LM Studio CLI in its standard place. */
export function defaultTools(
  command: string,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): RuntimeTools {
  const system = join(env.SystemRoot ?? "C:\\Windows", "System32");
  return {
    lms:
      command === "lms"
        ? join(home, ".lmstudio", "bin", "lms" + (process.platform === "win32" ? ".exe" : ""))
        : command,
    nvidiaSmi:
      process.platform === "win32"
        ? join(system, "nvidia-smi.exe")
        : "nvidia-smi",
    powershell: join(system, "WindowsPowerShell", "v1.0", "powershell.exe"),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function createRuntime(
  config: ManagedRuntimeConfig,
  role: Pick<RoleConfig, "baseUrl" | "model" | "images" | "extraBody">,
  deps: RuntimeDeps,
  options: RuntimeOptions = {},
): LocalRuntime {
  const lm = config.lmstudio;
  if (config.manage && !lm) throw new Error("LM Studio model required");
  const identifier = config.manage
    ? "lh-" + (deps.randomId ?? randomUUID)()
    : role.model;
  const base = new URL(role.baseUrl.replace(/\/$/, "") + "/");
  if (!["127.0.0.1", "localhost"].includes(base.hostname))
    throw new Error("Local model required");
  const port = Number(base.port || (base.protocol === "https:" ? 443 : 80));
  // Speed is measured when asked to, and always when there is a minimum to enforce.
  const probing = (options.probe ?? true) || config.minTokensPerSecond > 0;
  let state: "stopped" | "starting" | "ready" = "stopped";
  let loaded = false;
  let failure: RuntimeFailure | null = null;
  let device: RuntimeDevice | null = null;
  let speed: number | null = null;
  let slowUntil = 0;
  let pending: Promise<void> | null = null;
  let lastFree: number | null = null;

  const lms = (args: string[], timeoutMs = COMMAND_MS) =>
    deps.exec(deps.tools.lms, args, timeoutMs);

  function setFailure(next: RuntimeFailure | null) {
    if (next === failure) return;
    failure = next;
    if (next)
      deps.log.warn("runtime_waiting", {
        failure: next,
        ...(lastFree === null ? {} : { freeVramMb: lastFree }),
        ...(next === "slow" && speed !== null ? { tokensPerSecond: speed } : {}),
      });
    else deps.log.info("runtime_recovered");
  }

  type Instance = { sizeBytes?: unknown };
  /** Our instance as LM Studio lists it: absent, not the expected model, or ok. */
  async function inspect(): Promise<
    { kind: "absent" } | { kind: "mismatch" } | { kind: "ok"; instance: Instance }
  > {
    const list = parseJson(await lms(["ps", "--json"]));
    const m = Array.isArray(list)
      ? list.find((item) => item?.identifier === identifier)
      : undefined;
    if (!m) return { kind: "absent" };
    const expected =
      m.modelKey === lm!.modelKey &&
      m.publisher === lm!.publisher &&
      m.deviceIdentifier === null &&
      (!role.images || m.vision === true) &&
      m.quantization?.name === lm!.quantization &&
      // LM Studio sizes the context itself; it must hold at least what we need.
      typeof m.contextLength === "number" &&
      m.contextLength >= lm!.contextLength;
    return expected ? { kind: "ok", instance: m } : { kind: "mismatch" };
  }
  async function present(any = false) {
    const found = await inspect();
    return any ? found.kind !== "absent" : found.kind === "ok";
  }
  async function server() {
    const status = async () => {
      try {
        return parseJson(await lms(["server", "status", "--json"])) as {
          running?: unknown;
          port?: unknown;
        } | null;
      } catch {
        throw new RuntimeError("server");
      }
    };
    if ((await status())?.running === false) {
      try {
        await lms([
          "server",
          "start",
          "--bind",
          "127.0.0.1",
          "--port",
          String(port),
        ]);
      } catch {
        throw new RuntimeError("server");
      }
    }
    const live = await status();
    if (live?.running !== true || live.port !== port)
      throw new RuntimeError("server");
  }
  async function loopbackOnly() {
    let out: string;
    try {
      out = await deps.exec(
        deps.tools.powershell,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction Stop | Select-Object -ExpandProperty LocalAddress`,
        ],
        COMMAND_MS,
      );
    } catch {
      throw new RuntimeError("not_loopback");
    }
    const bindings = out.trim().split(/\s+/).filter(Boolean);
    if (!bindings.length || !bindings.every((a) => LOOPBACK.has(a)))
      throw new RuntimeError("not_loopback");
  }
  async function freeVramMb() {
    try {
      const out = await deps.exec(
        deps.tools.nvidiaSmi,
        ["--query-gpu=memory.free", "--format=csv,noheader,nounits"],
        COMMAND_MS,
      );
      const free = Number(out.trim().split(/\r?\n/)[0]);
      return Number.isFinite(free) && out.trim() ? free : null;
    } catch {
      return null;
    }
  }
  /**
   * Never falls back to the CPU unless the config allows it. The ratio is only
   * a request: LM Studio's current llama.cpp engine fits the model to the free
   * memory on its own, so `device` is measured after loading, not assumed here.
   */
  function choose(free: number | null): { gpu: string; device: RuntimeDevice } {
    const min = config.minFreeVramMb;
    const full = config.fullGpuFreeVramMb ?? min;
    if (free !== null && free >= min)
      return free >= full
        ? { gpu: String(config.gpuOffload.full), device: "gpu" }
        : { gpu: String(config.gpuOffload.partial), device: "gpu_partial" };
    if (config.allowCpu) {
      deps.log.warn("cpu_mode", free === null ? {} : { freeVramMb: free });
      return { gpu: "off", device: "cpu" };
    }
    throw new RuntimeError(free === null ? "vram_unknown" : "vram");
  }
  /** What the card really holds of our model: memory taken by the load vs the model's size. */
  function measuredDevice(
    before: number | null,
    after: number | null,
    instance: Instance,
    asked: RuntimeDevice,
  ): RuntimeDevice {
    if (before === null || after === null) return asked;
    const used = Math.max(0, before - after);
    const size =
      typeof instance.sizeBytes === "number" ? instance.sizeBytes / 2 ** 20 : null;
    if (used < GPU_MIN_MB) return "cpu";
    return size !== null && used >= size * 0.95 ? "gpu" : "gpu_partial";
  }
  async function unloadQuietly() {
    try {
      await lms(["unload", identifier]);
      loaded = false;
    } catch {
      /* Not loaded, or LM Studio will drop it after its idle limit. */
    }
  }
  async function chat(maxTokens: number, prompt: string, timeoutMs: number) {
    const response = await deps.fetch(new URL("chat/completions", base), {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(Math.max(1_000, timeoutMs)),
      body: JSON.stringify({
        ...role.extraBody,
        model: identifier,
        temperature: 0,
        max_tokens: maxTokens,
        stream: false,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("status " + response.status);
    }
    return (await response.json()) as { usage?: { completion_tokens?: unknown } };
  }
  /** One token from our instance: the only proof that its load really finished. */
  async function answers(timeoutMs: number) {
    try {
      await chat(1, "Say OK.", Math.min(READY_PING_MS, timeoutMs));
      return true;
    } catch {
      return false;
    }
  }
  /**
   * Loads our instance. Ready means LM Studio lists it as the expected model AND
   * it answers (or `lms load` ended well). `lms load` can keep drawing its bar
   * long after the model is usable, or end with an error although the model is
   * loaded: neither decides on its own. Past the deadline the load counts as
   * failed. The lms process never outlives this call.
   */
  async function loadOwn(gpu: string, deadline: number): Promise<Instance> {
    const proc = deps.launch(deps.tools.lms, [
      "load",
      lm!.modelKey,
      "--gpu",
      gpu,
      "--context-length",
      String(lm!.contextLength),
      // No "--parallel 1": with it LM Studio 0.4 (llama.cpp engine 2.89) keeps
      // the small context and its server never finishes loading this model
      // (measured: stuck for 10 minutes, then aborted). Without it the engine
      // sizes the context itself (about 128k) and loads in about 15 s.
      "--identifier",
      identifier,
      "--ttl",
      String(lm!.ttlSeconds),
      "-y",
    ]);
    let exit: number | null | undefined;
    void proc.exited.then((code) => {
      exit = code;
    });
    let absentAfterExit = 0;
    try {
      while (deps.now() < deadline) {
        let found: Awaited<ReturnType<typeof inspect>>;
        try {
          found = await inspect();
        } catch {
          found = { kind: "absent" };
        }
        if (found.kind === "mismatch") throw new RuntimeError("model_mismatch");
        if (found.kind === "ok") {
          if (exit === 0) return found.instance;
          if (await answers(deadline - deps.now())) return found.instance;
        } else if (exit !== undefined && ++absentAfterExit >= 2) {
          // lms ended and LM Studio does not list it: the load failed.
          throw new RuntimeError("load");
        }
        if (deps.now() >= deadline) break;
        await deps.sleep(POLL_MS);
      }
      deps.log.warn("load_timeout", { ms: config.startTimeoutSeconds * 1000 });
      throw new RuntimeError("load");
    } finally {
      proc.kill();
    }
  }
  async function probe() {
    const started = deps.now();
    let tokens: unknown;
    try {
      tokens = (
        await chat(
          64,
          "Count from 1 to 40, separated by spaces.",
          config.startTimeoutSeconds * 1000,
        )
      ).usage?.completion_tokens;
    } catch {
      throw new RuntimeError("probe");
    }
    const seconds = Math.max(0.001, (deps.now() - started) / 1000);
    if (typeof tokens !== "number" || tokens <= 0) return;
    speed = Math.round((tokens / seconds) * 10) / 10;
    if (speed < config.minTokensPerSecond) {
      deps.log.warn("slow_model", { tokensPerSecond: speed });
      slowUntil = deps.now() + SLOW_COOLDOWN_MS;
      throw new RuntimeError("slow");
    }
    deps.log.info("model_speed", { tokensPerSecond: speed });
  }

  async function start() {
    if (state === "ready") {
      let here = false;
      try {
        here = await present();
      } catch {
        here = false;
      }
      if (here) return;
      deps.log.warn("model_gone");
      state = "stopped";
      device = null;
    }
    // A load that just measured too slow is not retried at once: the reason stays visible.
    if (deps.now() < slowUntil) throw new RuntimeError("slow");
    state = "starting";
    try {
      // An instance of ours that LM Studio still lists would block the load.
      if (loaded) await unloadQuietly();
      await server();
      await loopbackOnly();
      lastFree = await freeVramMb();
      const choice = choose(lastFree);
      const started = deps.now();
      loaded = true;
      const instance = await loadOwn(
        choice.gpu,
        started + config.startTimeoutSeconds * 1000,
      );
      const after = await freeVramMb();
      device = measuredDevice(lastFree, after, instance, choice.device);
      if (device === "cpu" && !config.allowCpu) {
        // The engine ignored the card: never run on the CPU unless chosen.
        throw new RuntimeError("vram");
      }
      const usedVramMb =
        lastFree === null || after === null ? null : Math.max(0, lastFree - after);
      if (probing) await probe();
      state = "ready";
      deps.log.info("model_ready", {
        ms: deps.now() - started,
        status: device,
        ...(lastFree === null ? {} : { freeVramMb: lastFree }),
        ...(usedVramMb === null ? {} : { usedVramMb }),
      });
    } catch (error) {
      if (loaded) await unloadQuietly();
      state = "stopped";
      device = null;
      throw error;
    }
  }
  async function health() {
    try {
      const response = await deps.fetch(config.healthUrl, {
        redirect: "error",
        signal: AbortSignal.timeout(HEALTH_MS),
      });
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) throw new Error();
      state = "ready";
    } catch {
      state = "stopped";
      throw new RuntimeError("server");
    }
  }

  return {
    identifier,
    state: () => state,
    reason: () => failure,
    device: () => device,
    tokensPerSecond: () => speed,
    endpoint: () => ({ baseUrl: role.baseUrl, apiKey: null }),
    ensureReady() {
      if (!pending)
        pending = (async () => {
          try {
            await (config.manage ? start() : health());
            setFailure(null);
          } catch (error) {
            const reason =
              error instanceof RuntimeError ? error.reason : "server";
            setFailure(reason);
            throw error instanceof RuntimeError
              ? error
              : new RuntimeError(reason);
          }
        })().finally(() => {
          pending = null;
        });
      return pending;
    },
    async stop() {
      if (!config.manage) return;
      if (pending) await pending.catch(() => undefined);
      if (!loaded) {
        state = "stopped";
        return;
      }
      try {
        await lms(["unload", identifier]);
      } catch {
        let here = true;
        try {
          here = await present(true);
        } catch {
          here = true;
        }
        if (here) {
          deps.log.warn("unload_failed");
          throw new RuntimeError("unload");
        }
      }
      loaded = false;
      state = "stopped";
      device = null;
      deps.log.info("model_unloaded");
    },
  };
}
