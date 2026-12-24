import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { isAllowedServerUrl, loadConfig } from "../src/config.ts";
import { createLogger } from "../src/log.ts";

function withFile(value: unknown, check: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "lh-"));
  try {
    const file = join(dir, "config.json");
    writeFileSync(file, JSON.stringify(value));
    check(file);
  } finally {
    rmSync(dir, { recursive: true });
  }
}
const example = loadConfig("config.example.json");
const raw = JSON.parse(readFileSync("config.example.json", "utf8"));

it("loads the example config with its llama-server runtime, LM Studio kept as the alternative", () => {
  expect(example.runtime).toMatchObject({
    manage: true,
    engine: "llama-server",
    minFreeVramMb: 7200,
    minTokensPerSecond: 5,
    allowCpu: false,
    lmstudio: { quantization: "IQ3_S" },
    llamaServer: { contextLength: 32768, expertLayers: 40, vramBaseMb: 5100, vramPerLayerMb: 370, vramMarginMb: 2500 },
  });
  expect(example.roles.reader.requestTimeoutSeconds).toBe(180);
  // Three minutes unless the owner's file says something else.
  const reader = { ...raw.roles.reader };
  delete reader.requestTimeoutSeconds;
  withFile({ ...raw, roles: { reader } }, (path) => expect(loadConfig(path).roles.reader.requestTimeoutSeconds).toBe(180));
  withFile({ ...raw, roles: { reader: { ...reader, requestTimeoutSeconds: 600 } } }, (path) => expect(loadConfig(path).roles.reader.requestTimeoutSeconds).toBe(600));
  // A config without "engine" keeps working as before: LM Studio.
  const runtime: Record<string, unknown> = { ...raw.runtime };
  delete runtime.engine;
  withFile({ ...raw, runtime }, (path) => expect(loadConfig(path).runtime.engine).toBe("lmstudio"));
});
it("never lets extra llama-server arguments open it up, log content or override the placement", () => {
  for (const args of [
    ["--host", "0.0.0.0"],
    ["--host=0.0.0.0"],
    ["--api-key", "x"],
    ["--log-prompts-dir", "x"],
    ["--log-file", "x"],
    ["--webui"],
    ["-v"],
    ["--slot-save-path", "x"],
    ["-ngl", "99"],
    ["--n-cpu-moe", "0"],
    ["--fit", "on"],
    ["-c", "131072"],
    // Not on the allow list: --rpc sends the work to another machine.
    ["--rpc", "192.0.2.10:50052"],
    ["--rpc=192.0.2.10:50052"],
    ["-md", "draft.gguf"],
    ["--chat-template-file", "x.jinja"],
    ["--threads", "../x"],
    ["--mlock=1"],
    ["-t"],
    ["stray"],
  ])
    withFile({ ...raw, runtime: { ...raw.runtime, args } }, (path) => expect(() => loadConfig(path)).toThrow());
  withFile({ ...raw, runtime: { ...raw.runtime, args: ["--load-mode", "none", "-fa", "on"] } }, (path) =>
    expect(loadConfig(path).runtime.args).toEqual(["--load-mode", "none", "-fa", "on"]),
  );
  const tuned = ["-t", "8", "--batch-size=512", "--mlock", "-ctk", "q8_0"];
  withFile({ ...raw, runtime: { ...raw.runtime, args: tuned } }, (path) =>
    expect(loadConfig(path).runtime.args).toEqual(tuned),
  );
});
it("allows plain http to the app only on this machine", () => {
  expect(isAllowedServerUrl("http://127.0.0.1:3000")).toBe(true);
  expect(isAllowedServerUrl("http://localhost:3000")).toBe(true);
  expect(isAllowedServerUrl("https://reader.example.ts.net")).toBe(true);
  expect(isAllowedServerUrl("http://reader.example.ts.net")).toBe(false);
  expect(isAllowedServerUrl("http://localhost.example.org")).toBe(false);
  expect(isAllowedServerUrl("https://reader.example.ts.net/x")).toBe(false);
  withFile({ ...raw, serverUrl: "http://127.0.0.1:3000" }, (path) =>
    expect(loadConfig(path).serverUrl).toBe("http://127.0.0.1:3000"),
  );
});
it("defaults to no CPU fallback", () => {
  const runtime: Record<string, unknown> = { ...example.runtime };
  delete runtime.allowCpu;
  delete runtime.gpuOffload;
  withFile({ ...raw, runtime }, (path) => {
    expect(loadConfig(path).runtime.allowCpu).toBe(false);
    expect(loadConfig(path).runtime.gpuOffload).toEqual({ partial: 0.15, full: 0.8 });
  });
});
it("the independent reader is off unless its files are given, needs the managed llama-server and is never the main model", () => {
  expect(example.independentReader).toBeUndefined();
  const files = { model: "~/M/PaddleOCR-VL-1.8-GGUF.gguf", mmproj: "~/M/PaddleOCR-VL-1.8-GGUF-mmproj.gguf" };
  withFile({ ...raw, independentReader: files }, (path) =>
    expect(loadConfig(path).independentReader).toEqual({ ...files, contextLength: 8192, vramMb: 2400, vramMarginMb: 400 }),
  );
  const main = example.runtime.llamaServer!;
  for (const change of [
    { independentReader: { model: files.model } },
    { independentReader: { ...files, url: "http://127.0.0.1:1" } },
    { independentReader: files, runtime: { ...example.runtime, engine: "lmstudio" } },
    { independentReader: files, runtime: { ...example.runtime, manage: false } },
    { independentReader: { ...files, model: main.model } },
    { runtime: { ...example.runtime, llamaServer: { ...main, ...files } } },
  ])
    withFile({ ...raw, ...change }, (path) => expect(() => loadConfig(path)).toThrow());
});
it("refuses inconsistent runtime settings", () => {
  for (const runtime of [
    { ...example.runtime, fullGpuFreeVramMb: 100 },
    { ...example.runtime, llamaServer: undefined },
    { ...example.runtime, engine: "lmstudio", lmstudio: undefined },
    { ...example.runtime, engine: "vllm" },
    { ...example.runtime, allowCpu: "yes" },
    { ...example.runtime, gpuOffload: { partial: 0, full: 2 } },
  ])
    withFile({ ...raw, runtime }, (path) => expect(() => loadConfig(path)).toThrow());
});
it("logs a runtime reason without content", () => {
  const lines: string[] = [];
  createLogger((l) => lines.push(l), () => new Date(0)).warn("runtime_waiting", {
    failure: "vram",
    freeVramMb: 4000,
  });
  expect(JSON.parse(lines[0])).toEqual({
    time: "1970-01-01T00:00:00.000Z",
    level: "warn",
    event: "runtime_waiting",
    failure: "vram",
    freeVramMb: 4000,
  });
});

it("one file carries the egress settings, local by default", () => {
  expect(example.egress).toMatchObject({ mode: "local", approval: "each", privateNames: [] });
  const { egress: _drop, ...noEgress } = raw;
  void _drop;
  withFile(noEgress, (path) => expect(loadConfig(path).egress.mode).toBe("local"));
  withFile({ ...raw, egress: { mode: "hybrid", exchangeDir: "Intercambio", stateDir: "Salida" } }, (path) => {
    const config = loadConfig(path);
    expect(config.egress.mode).toBe("hybrid");
    expect(config.egress.exchangeDir).toBe(join(dirname(path), "Intercambio"));
    expect(config.egress.stateDir).toBe(join(dirname(path), "Salida"));
  });
  for (const egress of [
    { mode: "hybrid", exchangeDir: "x", stateDir: "x" },
    { mode: "hybrid", exchangeDir: "x", stateDir: join("x", "y") },
    { mode: "cloud" },
    { mode: "local", other: true },
  ])
    withFile({ ...raw, egress }, (path) => expect(() => loadConfig(path)).toThrow());
});

it("egress.responder: none by default, codex with bounded settings, strict", () => {
  expect(example.egress.responder).toEqual({ kind: "none" });
  withFile({ ...raw, egress: { mode: "hybrid", responder: { kind: "codex" } } }, (path) =>
    expect(loadConfig(path).egress.responder).toEqual({ kind: "codex", timeoutMs: 90_000, maxAttempts: 3 }),
  );
  withFile(
    { ...raw, egress: { mode: "hybrid", responder: { kind: "codex", command: "bin/codex.exe", model: "gpt-5.5-mini", effort: "high", timeoutSeconds: 30, maxAttempts: 1 } } },
    (path) =>
      expect(loadConfig(path).egress.responder).toEqual({
        kind: "codex",
        command: join(dirname(path), "bin", "codex.exe"),
        model: "gpt-5.5-mini",
        effort: "high",
        timeoutMs: 30_000,
        maxAttempts: 1,
      }),
  );
  for (const responder of [
    { kind: "chatgpt" },
    { kind: "none", command: "x" },
    { kind: "codex", timeoutSeconds: 5 },
    { kind: "codex", timeoutSeconds: 3600 },
    { kind: "codex", maxAttempts: 0 },
    { kind: "codex", model: "-c evil" },
    { kind: "codex", effort: "max; evil" },
    { kind: "codex", other: true },
  ])
    withFile({ ...raw, egress: { mode: "hybrid", responder } }, (path) => expect(() => loadConfig(path)).toThrow());
});
