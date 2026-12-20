import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import type { RoleConfig } from "./types.ts";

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

// Only talk to a locally installed LM Studio and our own model instance.
export async function withQwen<T>(work: (role: RoleConfig) => Promise<T>) {
  const exe = join(homedir(), ".lmstudio", "bin", "lms.exe");
  const run = (...args: string[]) =>
    execFileSync(exe, args, {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 240000,
    });
  const model = "lh-" + randomUUID();
  const key = "qwen4-35b-a3b-uncensored";
  const status = JSON.parse(run("server", "status", "--json"));
  if (status.running === false) {
    run("server", "start", "--bind", "127.0.0.1", "--port", "1234");
  }
  const live = JSON.parse(run("server", "status", "--json"));
  if (live.running !== true || live.port !== 1234) throw new Error();
  const bindings = execFileSync(
    join(
      process.env.SystemRoot!,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    ),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-NetTCPConnection -LocalPort 1234 -State Listen -ErrorAction Stop | Select-Object -ExpandProperty LocalAddress",
    ],
    { encoding: "utf8", windowsHide: true },
  )
    .trim()
    .split(/\s+/);
  if (!bindings.every((a) => a === "127.0.0.1" || a === "::1"))
    throw new Error();
  let gpu = "off";
  try {
    const free = Number(
      execFileSync(
        join(process.env.SystemRoot!, "System32", "nvidia-smi.exe"),
        ["--query-gpu=memory.free", "--format=csv,noheader,nounits"],
        { encoding: "utf8", windowsHide: true },
      ).trim(),
    );
    if (free >= 9000) gpu = free >= 21500 ? "0.8" : "0.15";
  } catch {
    /* CPU is the conservative fallback. */
  }
  console.error("Cargando Qwen en LM Studio. Puede tardar varios minutos.");
  let loaded = false;
  try {
    run(
      "load",
      key,
      "--gpu",
      gpu,
      "--context-length",
      "8192",
      "--parallel",
      "1",
      "--identifier",
      model,
      "--ttl",
      "600",
      "-y",
    );
    loaded = true;
    const instances = JSON.parse(run("ps", "--json"));
    if (
      !Array.isArray(instances) ||
      !instances.some(
        (m) =>
          m.identifier === model &&
          m.modelKey === key &&
          m.publisher === "AtomicChat" &&
          m.deviceIdentifier === null &&
          m.vision &&
          m.quantization?.name === "IQ3_S",
      )
    )
      throw new Error();
    return await work({
      baseUrl: "http://127.0.0.1:1234/v1",
      model,
      images: true,
      extraBody: { reasoning_effort: "none" },
      thinkingLowBody: { reasoning_effort: "low" },
    });
  } finally {
    if (loaded)
      try {
        run("unload", model);
      } catch {
        console.error(
          "Comprueba la memoria en LM Studio. El modelo tiene un límite de inactividad de diez minutos.",
        );
      }
  }
}
