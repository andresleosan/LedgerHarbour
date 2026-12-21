import { expect, it, vi } from "vitest";
import { RuntimeError, createRuntime, type RuntimeDeps } from "../src/model/runtime.ts";
import type { LogFields, ManagedRuntimeConfig } from "../src/types.ts";

const tools = { lms: "lms-fake", nvidiaSmi: "smi-fake", powershell: "ps-fake" };
const base: ManagedRuntimeConfig = {
  manage: true,
  command: "lms",
  args: [],
  healthUrl: "http://127.0.0.1:1234/v1/models",
  minFreeVramMb: 9000,
  fullGpuFreeVramMb: 21500,
  allowCpu: false,
  gpuOffload: { partial: 0.15, full: 0.8 },
  minTokensPerSecond: 0,
  startTimeoutSeconds: 60,
  lmstudio: {
    modelKey: "synthetic-model",
    publisher: "Synthetic",
    quantization: "Q4",
    contextLength: 4096,
    ttlSeconds: 300,
  },
};
const role = {
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "reader",
  images: true,
  extraBody: {},
};
interface Machine {
  running?: boolean;
  port?: number;
  bindings?: string;
  free?: string | null;
  instance?: Record<string, unknown>;
  loadFails?: boolean;
}
function setup(
  machine: Machine = {},
  config: Partial<ManagedRuntimeConfig> = {},
  options: { probe?: boolean; fetch?: typeof fetch } = {},
) {
  const calls: string[][] = [];
  const loaded = new Set<string>();
  const events: [string, string, LogFields | undefined][] = [];
  let clock = 0;
  const exec = vi.fn(async (file: string, args: string[]) => {
    calls.push([file, ...args]);
    if (file === tools.nvidiaSmi) {
      if (machine.free == null) throw new Error("missing");
      return machine.free;
    }
    if (file === tools.powershell) return machine.bindings ?? "127.0.0.1\r\n";
    const [a, b] = args;
    if (a === "server" && b === "status")
      return JSON.stringify({ running: machine.running ?? true, port: machine.port ?? 1234 });
    if (a === "server" && b === "start") {
      machine.running = true;
      return "";
    }
    if (a === "load") {
      if (machine.loadFails) throw new Error("load");
      loaded.add(args[args.indexOf("--identifier") + 1]);
      return "";
    }
    if (a === "ps")
      return JSON.stringify([
        { identifier: "someone-else", modelKey: "other" },
        ...[...loaded].map((identifier) => ({
          identifier,
          modelKey: "synthetic-model",
          publisher: "Synthetic",
          deviceIdentifier: null,
          vision: true,
          quantization: { name: "Q4" },
          ...machine.instance,
        })),
      ]);
    if (a === "unload") {
      if (!loaded.delete(b)) throw new Error("not loaded");
      return "";
    }
    throw new Error("unexpected " + args.join(" "));
  });
  const deps: RuntimeDeps = {
    exec,
    fetch:
      options.fetch ??
      (async () => {
        throw new Error("no network in tests");
      }),
    log: {
      info: (e, f) => events.push(["info", e, f]),
      warn: (e, f) => events.push(["warn", e, f]),
    },
    now: () => clock,
    tools,
    randomId: () => "synthetic-id",
  };
  const runtime = createRuntime({ ...base, ...config }, role, deps, {
    probe: options.probe ?? false,
  });
  return {
    runtime,
    calls,
    loaded,
    events,
    exec,
    lmsCalls: () => calls.filter(([f]) => f === tools.lms).map(([, ...a]) => a),
    tick: (ms: number) => (clock += ms),
  };
}
const gpuArg = (calls: string[][]) => {
  const load = calls.find(([, a]) => a === "load")!;
  return load[load.indexOf("--gpu") + 1];
};

it("does not load the model when the card has too little free memory, and says why", async () => {
  const s = setup({ free: "4000" });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "vram" });
  await expect(s.runtime.ensureReady()).rejects.toBeInstanceOf(RuntimeError);
  expect(s.lmsCalls().some(([a]) => a === "load")).toBe(false);
  expect(s.runtime.state()).toBe("stopped");
  expect(s.runtime.reason()).toBe("vram");
  // One line, only when the reason changes, with no content.
  expect(s.events.filter(([, e]) => e === "runtime_waiting")).toEqual([
    ["warn", "runtime_waiting", { failure: "vram", freeVramMb: 4000 }],
  ]);
});
it("never falls back to the CPU unless the config allows it", async () => {
  const unknown = setup({ free: null });
  await expect(unknown.runtime.ensureReady()).rejects.toMatchObject({
    reason: "vram_unknown",
  });
  expect(unknown.lmsCalls().some(([a]) => a === "load")).toBe(false);
  const cpu = setup({ free: "1000" }, { allowCpu: true });
  await cpu.runtime.ensureReady();
  expect(gpuArg(cpu.calls)).toBe("off");
  expect(cpu.runtime.device()).toBe("cpu");
  expect(cpu.events.some(([l, e]) => l === "warn" && e === "cpu_mode")).toBe(true);
});
it("takes the offload from the configured thresholds", async () => {
  const full = setup({ free: "22000" });
  await full.runtime.ensureReady();
  expect(gpuArg(full.calls)).toBe("0.8");
  const partial = setup({ free: "12000" });
  await partial.runtime.ensureReady();
  expect(gpuArg(partial.calls)).toBe("0.15");
  expect(partial.runtime.device()).toBe("gpu_partial");
  const lower = setup(
    { free: "12000" },
    { minFreeVramMb: 5000, fullGpuFreeVramMb: 10000, gpuOffload: { partial: 0.3, full: 1 } },
  );
  await lower.runtime.ensureReady();
  expect(gpuArg(lower.calls)).toBe("1");
});
it("loads our own instance with a random identifier and checks it", async () => {
  const s = setup({ free: "22000" });
  await s.runtime.ensureReady();
  expect(s.runtime.identifier).toBe("lh-synthetic-id");
  expect(s.runtime.state()).toBe("ready");
  expect(s.runtime.reason()).toBeNull();
  expect(s.lmsCalls().find(([a]) => a === "load")).toEqual([
    "load", "synthetic-model", "--gpu", "0.8", "--context-length", "4096",
    "--parallel", "1", "--identifier", "lh-synthetic-id", "--ttl", "300", "-y",
  ]);
});
it("starts the LM Studio server on loopback when it is off", async () => {
  const s = setup({ running: false, free: "22000" });
  await s.runtime.ensureReady();
  expect(s.lmsCalls()).toContainEqual([
    "server", "start", "--bind", "127.0.0.1", "--port", "1234",
  ]);
});
it("refuses a server that listens beyond this machine", async () => {
  const s = setup({ bindings: "0.0.0.0\r\n", free: "22000" });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "not_loopback" });
  expect(s.lmsCalls().some(([a]) => a === "load")).toBe(false);
});
it("refuses a server on another port", async () => {
  const s = setup({ port: 4321, free: "22000" });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "server" });
});
it("unloads only its own instance when the loaded model is not the expected one", async () => {
  const s = setup({ free: "22000", instance: { quantization: { name: "Q8" } } });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "model_mismatch" });
  const unloads = s.lmsCalls().filter(([a]) => a === "unload");
  expect(unloads).toEqual([["unload", "lh-synthetic-id"]]);
  expect(s.runtime.state()).toBe("stopped");
});
it("checks vision when the role sends images", async () => {
  const s = setup({ free: "22000", instance: { vision: false } });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "model_mismatch" });
});
it("starts once for two callers", async () => {
  const s = setup({ free: "22000" });
  await Promise.all([s.runtime.ensureReady(), s.runtime.ensureReady()]);
  expect(s.lmsCalls().filter(([a]) => a === "load")).toHaveLength(1);
});
it("reloads when LM Studio dropped the instance", async () => {
  const s = setup({ free: "22000" });
  await s.runtime.ensureReady();
  s.loaded.clear();
  await s.runtime.ensureReady();
  expect(s.lmsCalls().filter(([a]) => a === "load")).toHaveLength(2);
  expect(s.events.some(([, e]) => e === "model_gone")).toBe(true);
  expect(s.runtime.state()).toBe("ready");
});
it("a failed load leaves the state stopped with the reason", async () => {
  const s = setup({ free: "22000", loadFails: true });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "load" });
  expect(s.runtime.state()).toBe("stopped");
  expect(s.runtime.reason()).toBe("load");
});
it("stop unloads only its own instance and the state is stopped", async () => {
  const s = setup({ free: "22000" });
  await s.runtime.stop();
  expect(s.lmsCalls()).toEqual([]);
  await s.runtime.ensureReady();
  await s.runtime.stop();
  expect(s.lmsCalls().filter(([a]) => a === "unload")).toEqual([
    ["unload", "lh-synthetic-id"],
  ]);
  expect(s.runtime.state()).toBe("stopped");
  // Nothing of anyone else is closed: no other unload, no kill.
  expect(s.calls.every(([f]) => Object.values(tools).includes(f))).toBe(true);
});
it("warns when the model runs slower than the minimum", async () => {
  const clock: { tick(ms: number): unknown } = { tick: () => 0 };
  const fetchFake = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    expect(JSON.parse(String(init?.body)).model).toBe("lh-synthetic-id");
    expect(init?.redirect).toBe("error");
    clock.tick(4000);
    return new Response(JSON.stringify({ usage: { completion_tokens: 40 } }));
  });
  const s = setup({ free: "22000" }, { minTokensPerSecond: 20 }, {
    probe: true,
    fetch: fetchFake as unknown as typeof fetch,
  });
  clock.tick = s.tick;
  await s.runtime.ensureReady();
  expect(s.events).toContainEqual(["warn", "slow_model", { tokensPerSecond: 10 }]);
});
it("a probe that fails leaves the model unloaded", async () => {
  const s = setup({ free: "22000" }, {}, { probe: true });
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "probe" });
  expect(s.loaded.size).toBe(0);
});
it("an unmanaged runtime only checks health", async () => {
  const fetchFake = vi.fn(async () => new Response("{}"));
  const s = setup({}, { manage: false, lmstudio: undefined }, {
    fetch: fetchFake as unknown as typeof fetch,
  });
  await s.runtime.ensureReady();
  expect(s.runtime.state()).toBe("ready");
  expect(s.runtime.identifier).toBe("reader");
  await s.runtime.stop();
  expect(s.calls).toEqual([]);
  fetchFake.mockImplementationOnce(async () => new Response("", { status: 503 }));
  await expect(s.runtime.ensureReady()).rejects.toMatchObject({ reason: "server" });
});
