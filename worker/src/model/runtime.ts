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
  | "unload";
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
export interface RuntimeTools {
  lms: string;
  nvidiaSmi: string;
  powershell: string;
}
export interface RuntimeDeps {
  exec: Exec;
  fetch: typeof fetch;
  log: Logger;
  now(): number;
  tools: RuntimeTools;
  randomId?(): string;
}
export interface RuntimeOptions {
  /** A short inference measures speed before the model counts as ready. Default true. */
  probe?: boolean;
}
export type RuntimeDevice = "gpu" | "gpu_partial" | "cpu";
export interface LocalRuntime extends ModelRuntime {
  /** The model name to send: our own LM Studio instance, or the configured model. */
  readonly identifier: string;
  /** Why the model is not ready, or null. No document content. */
  reason(): RuntimeFailure | null;
  device(): RuntimeDevice | null;
}

const COMMAND_MS = 60_000;
const HEALTH_MS = 5_000;
const LOOPBACK = new Set(["127.0.0.1", "::1"]);

export const execHidden: Exec = (file, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "ignore"],
      timeout: timeoutMs,
    });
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
  let state: "stopped" | "starting" | "ready" = "stopped";
  let loaded = false;
  let failure: RuntimeFailure | null = null;
  let device: RuntimeDevice | null = null;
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
      });
    else deps.log.info("runtime_recovered");
  }

  /** Our instance, with the expected model, vision and quantization unless `any`. */
  async function ours(any = false) {
    const list = parseJson(await lms(["ps", "--json"]));
    return (
      Array.isArray(list) &&
      list.some(
        (m) =>
          m?.identifier === identifier &&
          (any ||
          m.modelKey === lm!.modelKey &&
          m.publisher === lm!.publisher &&
          m.deviceIdentifier === null &&
          (!role.images || m.vision === true) &&
          m.quantization?.name === lm!.quantization),
      )
    );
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
  /** Never falls back to the CPU unless the config allows it. */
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
  async function unloadQuietly() {
    try {
      await lms(["unload", identifier]);
      loaded = false;
    } catch {
      /* Not loaded, or LM Studio will drop it after its idle limit. */
    }
  }
  async function probe() {
    const started = deps.now();
    let tokens: unknown;
    try {
      const response = await deps.fetch(new URL("chat/completions", base), {
        method: "POST",
        redirect: "error",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(config.startTimeoutSeconds * 1000),
        body: JSON.stringify({
          ...role.extraBody,
          model: identifier,
          temperature: 0,
          max_tokens: 64,
          stream: false,
          messages: [
            { role: "user", content: "Count from 1 to 40, separated by spaces." },
          ],
        }),
      });
      if (!response.ok) throw new Error();
      tokens = ((await response.json()) as { usage?: { completion_tokens?: unknown } })
        .usage?.completion_tokens;
    } catch {
      throw new RuntimeError("probe");
    }
    const seconds = Math.max(0.001, (deps.now() - started) / 1000);
    if (typeof tokens !== "number" || tokens <= 0) return;
    const tokensPerSecond = Math.round((tokens / seconds) * 10) / 10;
    if (tokensPerSecond < config.minTokensPerSecond)
      deps.log.warn("slow_model", { tokensPerSecond });
    else deps.log.info("model_speed", { tokensPerSecond });
  }

  async function start() {
    if (state === "ready") {
      let present = false;
      try {
        present = await ours();
      } catch {
        present = false;
      }
      if (present) return;
      deps.log.warn("model_gone");
      state = "stopped";
      device = null;
    }
    state = "starting";
    try {
      // An instance of ours that LM Studio still lists would block the load.
      if (loaded) await unloadQuietly();
      await server();
      await loopbackOnly();
      lastFree = await freeVramMb();
      const choice = choose(lastFree);
      loaded = true;
      try {
        await lms(
          [
            "load",
            lm!.modelKey,
            "--gpu",
            choice.gpu,
            "--context-length",
            String(lm!.contextLength),
            "--parallel",
            "1",
            "--identifier",
            identifier,
            "--ttl",
            String(lm!.ttlSeconds),
            "-y",
          ],
          config.startTimeoutSeconds * 1000,
        );
      } catch {
        throw new RuntimeError("load");
      }
      let verified = false;
      try {
        verified = await ours();
      } catch {
        verified = false;
      }
      if (!verified) throw new RuntimeError("model_mismatch");
      if (options.probe ?? true) await probe();
      device = choice.device;
      state = "ready";
      deps.log.info("model_ready", lastFree === null ? {} : { freeVramMb: lastFree });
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
        let present = true;
        try {
          present = await ours(true);
        } catch {
          present = true;
        }
        if (present) {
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
