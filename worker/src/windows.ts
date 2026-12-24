// The menu Lector.cmd opens. Everything stays on this PC unless the owner
// connects the reader to LedgerHarbour with its configuration file.
import { existsSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import {
  consoleIo,
  decideCommand,
  defaultConfigPath,
  pendingCommand,
  showDraftCommand,
  statusCommand,
  type Io,
} from "./commands.ts";
import { loadConfig } from "./config.ts";
import { createEgressBoundary } from "./egress/boundary.ts";
import { DEFAULT_EGRESS_CONFIG } from "./egress/config.ts";
import type { ManagedRuntimeConfig, ReaderConfig, RoleConfig } from "./types.ts";

/** The launcher's own settings when there is no configuration file. */
export const QWEN_RUNTIME: ManagedRuntimeConfig = {
  manage: true,
  // The reader starts llama-server itself and decides how much of the model
  // goes to the card (docs/medicion-motor.md). LM Studio stays as the
  // alternative: engine "lmstudio" with minFreeVramMb 20000.
  engine: "llama-server",
  command: "lms",
  args: ["--load-mode", "none"],
  healthUrl: "http://127.0.0.1:1234/v1/models",
  minFreeVramMb: 7200,
  fullGpuFreeVramMb: 20000,
  // A busy card means waiting with the reason on screen; the CPU only when chosen in the menu.
  allowCpu: false,
  gpuOffload: { partial: 0.15, full: 0.8 },
  minTokensPerSecond: 5,
  startTimeoutSeconds: 120,
  lmstudio: {
    modelKey: "qwen4-35b-a3b-uncensored",
    publisher: "AtomicChat",
    quantization: "IQ3_S",
    contextLength: 8192,
    ttlSeconds: 600,
  },
  llamaServer: {
    // LM Studio's own build of llama-server: signed, so Windows lets it run.
    executable: "~/.lmstudio/extensions/backends/llama.cpp-win-x86_64-nvidia-cuda12-avx2-2.89.0/llama-server.exe",
    libraryDirs: ["~/.lmstudio/extensions/backends/vendor/win-llama-cuda12-vendor-v2"],
    model: "~/LedgerHarbour-Models/Qwen4-35B-A3B-Uncensored-GGUF/Qwen4-35B-A3B-Uncensored-AD-IQ3_S-00001-of-00002.gguf",
    mmproj: "~/LedgerHarbour-Models/Qwen4-35B-A3B-Uncensored-GGUF/mmproj-Qwen4-35B-A3B-F16.gguf",
    contextLength: 32768,
    expertLayers: 40,
    vramBaseMb: 5100,
    vramPerLayerMb: 370,
    vramMarginMb: 2500,
  },
};
export const QWEN_ROLE: RoleConfig = {
  baseUrl: "http://127.0.0.1:1234/v1",
  model: "qwen",
  images: true,
  extraBody: { reasoning_effort: "none" },
  thinkingLowBody: { reasoning_effort: "low" },
  requestTimeoutSeconds: 180,
};

/** What the menu and `diagnose` use without a configuration file: local only. */
export function launcherConfig(): Pick<ReaderConfig, "runtime" | "roles" | "kinds" | "egress"> {
  return {
    runtime: QWEN_RUNTIME,
    roles: { reader: QWEN_ROLE },
    kinds: ["line_proposal", "invoice_read", "statement_read"],
    egress: DEFAULT_EGRESS_CONFIG,
  };
}

type Ask = (question: string) => Promise<string>;
async function withTerminal<T>(work: (ask: Ask) => Promise<T>) {
  const terminal = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await work(async (q) => (await terminal.question(q)).trim());
  } finally {
    // Closed before any long task, so Ctrl+C reaches it.
    terminal.close();
  }
}
const unquote = (path: string) => path.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");

export async function windowsMenu(io: Io = consoleIo): Promise<number> {
  const { readCommand, runCommand, diagnoseCommand } = await import("./main.ts");
  const configPath = defaultConfigPath();
  const configured = existsSync(configPath);
  const choice = await withTerminal(async (ask) => {
    io.err("LedgerHarbour · Lector local");
    io.err("1 Leer una factura (borrador cifrado)");
    io.err("2 Leer un extracto bancario (borrador cifrado)");
    io.err("3 Ver un borrador");
    if (configured) {
      io.err("4 Conectar con LedgerHarbour (run)");
      io.err("5 Estado");
    }
    io.err("6 Diagnóstico");
    if (configured) io.err("7 Consultas externas pendientes");
    else io.err("(Sin configuración: para conectar con la app, instala con scripts\\windows\\instalar.ps1.)");
    io.err("0 Salir");
    const option = await ask("> ");
    const valid = configured ? ["0", "1", "2", "3", "4", "5", "6", "7"] : ["0", "1", "2", "3", "6"];
    if (!valid.includes(option)) return null;
    if (option === "1" || option === "2") {
      const engine = await ask("Motor: 1 Tarjeta gráfica (espera si está ocupada)   2 CPU (más lento)   > ");
      if (!["1", "2"].includes(engine)) return null;
      const source = unquote(await ask("Arrastra un PDF o JPEG aquí y pulsa Intro   > "));
      return { option, cpu: engine === "2", source };
    }
    if (option === "3") return { option, source: unquote(await ask("Arrastra el borrador (.lhdraft) aquí y pulsa Intro   > ")) };
    if (option === "6") {
      const depth = await ask("1 Rápido (tamaños)   2 Completo (huellas; tarda)   3 Completo, con carga e inferencia   > ");
      return ["1", "2", "3"].includes(depth) ? { option, depth } : null;
    }
    return { option };
  });
  if (!choice) {
    io.err("Opción no válida.");
    return 2;
  }
  switch (choice.option) {
    case "0":
      return 0;
    case "1":
    case "2": {
      const config = configured ? loadConfig(configPath) : launcherConfig();
      return readCommand(choice.option === "1" ? "invoice_read" : "statement_read", config, choice.source!, null, io, {
        allowCpu: choice.cpu,
      });
    }
    case "3":
      return showDraftCommand(choice.source!, io);
    case "4":
      return runCommand(configPath, io);
    case "5":
      return statusCommand(loadConfig(configPath), io);
    case "6":
      return diagnoseCommand(configured ? configPath : null, {
        sizeOnly: choice.depth === "1",
        load: choice.depth === "3",
        inference: choice.depth === "3",
      }, io);
    case "7": {
      const config = loadConfig(configPath);
      const egress = createEgressBoundary(config.egress);
      await pendingCommand(config, egress, io);
      if (config.egress.mode !== "hybrid" || !(await egress.listPending()).length) return 0;
      const answer = await withTerminal((ask) =>
        ask("Escribe «a <id>» para aprobar, «r <id>» para rechazar o pulsa Intro para salir   > "),
      );
      const m = /^([ar])\s+(\S+)$/i.exec(answer);
      return m ? decideCommand(config, egress, m[2], m[1].toLowerCase() === "a", io) : 0;
    }
  }
  return 2;
}
