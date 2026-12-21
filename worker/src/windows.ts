import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  createRuntime,
  defaultTools,
  execHidden,
} from "./model/runtime.ts";
import type { Logger, ManagedRuntimeConfig, RoleConfig } from "./types.ts";

export async function selectDocument() {
  const terminal = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    console.error("LedgerHarbour · Borradores privados");
    const kind = (
      await terminal.question("1 Factura   2 Extracto bancario   > ")
    ).trim();
    const mode = (
      await terminal.question(
        "1 Solo local   2 Revisar conceptos con ChatGPT   > ",
      )
    ).trim();
    if (!["1", "2"].includes(kind) || !["1", "2"].includes(mode))
      throw new Error();
    const source = (
      await terminal.question("Arrastra un PDF o JPEG aquí y pulsa Intro   > ")
    )
      .trim()
      .replace(/^"(.*)"$/, "$1");
    const folder = join(
      process.env.LOCALAPPDATA!,
      "LedgerHarbour",
      "Borradores",
    );
    await mkdir(folder, { recursive: true });
    return {
      kind:
        kind === "1" ? ("invoice_read" as const) : ("statement_read" as const),
      hybrid: mode === "2",
      source,
      target: join(folder, randomUUID() + ".json"),
    };
  } finally {
    terminal.close();
  }
}

/** The launcher's own settings: no config file on this path. */
export const QWEN_RUNTIME: ManagedRuntimeConfig = {
  manage: true,
  command: "lms",
  args: [],
  healthUrl: "http://127.0.0.1:1234/v1/models",
  minFreeVramMb: 9000,
  fullGpuFreeVramMb: 21500,
  // The launcher keeps working on a busy card, but says so.
  allowCpu: true,
  gpuOffload: { partial: 0.15, full: 0.8 },
  minTokensPerSecond: 0,
  startTimeoutSeconds: 240,
  lmstudio: {
    modelKey: "qwen4-35b-a3b-uncensored",
    publisher: "AtomicChat",
    quantization: "IQ3_S",
    contextLength: 8192,
    ttlSeconds: 600,
  },
};
const QWEN_ROLE: RoleConfig = {
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "qwen",
  images: true,
  extraBody: { reasoning_effort: "none" },
  thinkingLowBody: { reasoning_effort: "low" },
};
const console_: Logger = {
  info() {},
  warn(event) {
    if (event === "cpu_mode")
      console.error(
        "La tarjeta gráfica tiene poca memoria libre. Qwen se carga en la CPU y será más lento.",
      );
  },
};

// Only talk to a locally installed LM Studio and our own model instance.
export async function withQwen<T>(work: (role: RoleConfig) => Promise<T>) {
  const runtime = createRuntime(
    QWEN_RUNTIME,
    QWEN_ROLE,
    {
      exec: execHidden,
      fetch,
      log: console_,
      now: Date.now,
      tools: defaultTools(QWEN_RUNTIME.command),
    },
    { probe: false },
  );
  console.error("Cargando Qwen en LM Studio. Puede tardar varios minutos.");
  await runtime.ensureReady();
  try {
    return await work({ ...QWEN_ROLE, model: runtime.identifier });
  } finally {
    try {
      await runtime.stop();
    } catch {
      console.error(
        "Comprueba la memoria en LM Studio. El modelo tiene un límite de inactividad de diez minutos.",
      );
    }
  }
}
