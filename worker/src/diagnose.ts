// Inventory of the local reader's capabilities. Reads files and runs commands only
// through injected functions, so it can be tested without a GPU or real weights.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { freemem, homedir, totalmem } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export type CheckState = "ok" | "failed" | "not_checked";
/** "unverified": every size matches but hashes were skipped (sizeOnly). */
export type DownloadState = "ok" | "unverified" | "incomplete" | "corrupt" | "missing";

export interface FileProblem {
  /** Relative to the models folder, with forward slashes. */
  file: string;
  problem: "missing" | "size_mismatch" | "hash_mismatch" | "unreadable";
}
export interface ModelDiagnosis {
  /** Repository id as written in the manifest, e.g. "owner/name". */
  id: string;
  /** Folder relative to the models folder. */
  folder: string;
  files: number;
  bytes: number;
  download: DownloadState;
  /** How many files were checked by hash (sha256 for LFS, git blob sha1 otherwise). */
  hashed: number;
  problems: FileProblem[];
  load: CheckState;
  inference: CheckState;
  /** Short failure code from a load or inference check; never model output. */
  detail: string | null;
}
export interface DiagnoseReport {
  generatedAt: string;
  manifest: "ok" | "missing" | "invalid";
  models: ModelDiagnosis[];
  gpu: { name: string | null; totalMb: number; freeMb: number } | null;
  ram: { totalMb: number; freeMb: number };
  engine: { name: "lms" | "llama-server"; version: string | null };
  node: string;
  durationMs: number;
}

export interface DiagnoseDeps {
  /** Absolute path to the models folder; never printed. */
  modelsDir: string;
  readText(path: string): Promise<string>;
  /** Size in bytes, or null when absent. */
  size(path: string): Promise<number | null>;
  chunks(path: string): AsyncIterable<Uint8Array>;
  /** Runs a program and resolves with stdout; rejects on any failure. */
  run(program: "nvidia-smi" | "lms", args: string[]): Promise<string>;
  memory(): { totalBytes: number; freeBytes: number };
  nodeVersion: string;
  now(): number;
  /** Optional deep checks. They load the model, so they only run when asked. */
  checkLoad?(modelId: string): Promise<void>;
  checkInference?(modelId: string): Promise<void>;
  /** The engine the reader manages, when it is not LM Studio. */
  engine?: { name: "llama-server"; version(): Promise<string | null> };
}
export interface DiagnoseOptions {
  /** Load each model that has a check (default false). */
  load?: boolean;
  /** Run a short inference after a successful load (default false). */
  inference?: boolean;
  /** Skip hashing and only compare sizes (default false: hashes are required for "ok"). */
  sizeOnly?: boolean;
  /** Restrict to these manifest ids. */
  only?: string[];
}

const manifestSchema = z.array(
  z.tuple([
    z.string().regex(/^[^/\\]+\/[^/\\]+$/),
    z.string(),
    z.looseObject({
      rfilename: z
        .string()
        .min(1)
        .refine((p) => !p.split(/[\\/]/).includes("..") && !/^[\\/]|:/.test(p)),
      blobId: z.string().regex(/^[0-9a-f]{40}$/).optional(),
      size: z.int().nonnegative(),
      lfs: z
        .looseObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/) })
        .optional(),
    }),
  ]),
);

async function digest(
  deps: DiagnoseDeps,
  path: string,
  algorithm: "sha256" | "sha1",
  gitBlobSize?: number,
) {
  const hash = createHash(algorithm);
  if (gitBlobSize !== undefined) hash.update(`blob ${gitBlobSize}\0`);
  for await (const chunk of deps.chunks(path)) hash.update(chunk);
  return hash.digest("hex");
}

function code(error: unknown) {
  const name =
    error instanceof Error
      ? ((error as { reason?: unknown }).reason ?? error.name)
      : "error";
  return String(name).replace(/[^a-z0-9_]/gi, "").slice(0, 40) || "error";
}

export async function diagnose(
  deps: DiagnoseDeps,
  options: DiagnoseOptions = {},
): Promise<DiagnoseReport> {
  const started = deps.now();
  let manifest: DiagnoseReport["manifest"] = "ok";
  let entries: z.infer<typeof manifestSchema> = [];
  try {
    const raw = await deps.readText(join(deps.modelsDir, "manifest.json"));
    const parsed = manifestSchema.safeParse(JSON.parse(raw));
    if (parsed.success) entries = parsed.data;
    else manifest = "invalid";
  } catch (error) {
    manifest = error instanceof SyntaxError ? "invalid" : "missing";
  }
  const groups = new Map<string, z.infer<typeof manifestSchema>>();
  for (const entry of entries) {
    if (options.only && !options.only.includes(entry[0])) continue;
    groups.set(entry[0], [...(groups.get(entry[0]) ?? []), entry]);
  }
  const models: ModelDiagnosis[] = [];
  for (const [id, files] of groups) {
    const folder = id.split("/")[1];
    const problems: FileProblem[] = [];
    let hashed = 0;
    for (const [, , file] of files) {
      const relative = folder + "/" + file.rfilename.replace(/\\/g, "/");
      const path = join(deps.modelsDir, folder, ...file.rfilename.split(/[\\/]/));
      const size = await deps.size(path).catch(() => null);
      if (size === null) {
        problems.push({ file: relative, problem: "missing" });
        continue;
      }
      if (size !== file.size) {
        problems.push({ file: relative, problem: "size_mismatch" });
        continue;
      }
      if (options.sizeOnly) continue;
      try {
        const ok = file.lfs
          ? (await digest(deps, path, "sha256")) === file.lfs.sha256
          : file.blobId
            ? (await digest(deps, path, "sha1", file.size)) === file.blobId
            : null;
        if (ok === null) continue;
        hashed++;
        if (!ok) problems.push({ file: relative, problem: "hash_mismatch" });
      } catch {
        problems.push({ file: relative, problem: "unreadable" });
      }
    }
    const download: DownloadState = !problems.length
      ? options.sizeOnly
        ? "unverified"
        : "ok"
      : problems.every((p) => p.problem === "missing")
        ? "missing"
        : problems.some((p) => p.problem === "hash_mismatch")
          ? "corrupt"
          : "incomplete";
    const model: ModelDiagnosis = {
      id,
      folder,
      files: files.length,
      bytes: files.reduce((sum, [, , f]) => sum + f.size, 0),
      download,
      hashed,
      problems,
      load: "not_checked",
      inference: "not_checked",
      detail: null,
    };
    // A load is only worth trying on verified weights, and only when asked.
    if (options.load && download === "ok" && deps.checkLoad) {
      try {
        await deps.checkLoad(id);
        model.load = "ok";
      } catch (error) {
        model.load = "failed";
        model.detail = code(error);
      }
      if (options.inference && model.load === "ok" && deps.checkInference) {
        try {
          await deps.checkInference(id);
          model.inference = "ok";
        } catch (error) {
          model.inference = "failed";
          model.detail = code(error);
        }
      }
    }
    models.push(model);
  }
  let gpu: DiagnoseReport["gpu"] = null;
  try {
    const [name, total, free] = (
      await deps.run("nvidia-smi", [
        "--query-gpu=name,memory.total,memory.free",
        "--format=csv,noheader,nounits",
      ])
    )
      .trim()
      .split("\n")[0]
      .split(",")
      .map((s) => s.trim());
    if (Number.isFinite(Number(total)) && Number.isFinite(Number(free)))
      gpu = { name: name || null, totalMb: Number(total), freeMb: Number(free) };
  } catch {
    gpu = null;
  }
  let version: string | null = null;
  if (deps.engine) version = (await deps.engine.version().catch(() => null))?.slice(0, 60) ?? null;
  else try {
    // Recent CLIs answer {"version":"<commit>"}; older ones print a banner.
    const text = (await deps.run("lms", ["version", "--json"])).replace(/\x1b\[[0-9;]*m/g, "");
    try {
      const parsed = JSON.parse(text) as { version?: unknown };
      if (typeof parsed.version === "string") version = parsed.version;
    } catch {
      version =
        /(?:commit|version)[:\s]+v?([\w.+-]+)/i.exec(text)?.[1] ??
        /\d+\.\d+(?:\.\d+)?/.exec(text)?.[0] ??
        null;
    }
    version = version?.slice(0, 40) ?? null;
  } catch {
    version = null;
  }
  const memory = deps.memory();
  return {
    generatedAt: new Date(started).toISOString(),
    manifest,
    models,
    gpu,
    ram: {
      totalMb: Math.round(memory.totalBytes / 1048576),
      freeMb: Math.round(memory.freeBytes / 1048576),
    },
    engine: { name: deps.engine?.name ?? "lms", version },
    node: deps.nodeVersion,
    durationMs: Math.round(deps.now() - started),
  };
}

const STATE_ES: Record<CheckState | DownloadState, string> = {
  ok: "sí",
  unverified: "tamaño correcto, huellas sin comprobar",
  failed: "falló",
  not_checked: "no comprobado",
  incomplete: "incompleto",
  corrupt: "huella distinta",
  missing: "falta",
};
const PROBLEM_ES: Record<FileProblem["problem"], string> = {
  missing: "falta",
  size_mismatch: "tamaño distinto",
  hash_mismatch: "huella distinta",
  unreadable: "no se puede leer",
};
const gb = (bytes: number) => (bytes / 1e9).toFixed(1) + " GB";

/** Plain-text report in Spanish. Paths are relative to the models folder. */
export function formatDiagnosis(report: DiagnoseReport): string {
  const out = ["LedgerHarbour · Diagnóstico del lector local", ""];
  if (report.manifest !== "ok")
    out.push(
      "Inventario de modelos: " +
        (report.manifest === "missing" ? "no encontrado" : "no válido"),
    );
  for (const m of report.models) {
    out.push(`Modelo ${m.id} (${m.folder}, ${m.files} archivos, ${gb(m.bytes)})`);
    out.push(
      `  Descargado: ${STATE_ES[m.download]}` +
        (m.download === "ok" ? ` (${m.hashed} huellas verificadas)` : ""),
    );
    for (const p of m.problems.slice(0, 5))
      out.push(`    - ${p.file}: ${PROBLEM_ES[p.problem]}`);
    if (m.problems.length > 5)
      out.push(`    - y ${m.problems.length - 5} más`);
    out.push(`  Carga correcta: ${STATE_ES[m.load]}`);
    out.push(`  Inferencia verificada: ${STATE_ES[m.inference]}`);
    if (m.detail) out.push(`  Código: ${m.detail}`);
  }
  out.push("");
  out.push(
    report.gpu
      ? `Tarjeta gráfica: ${report.gpu.name ?? "sin nombre"}, VRAM ${report.gpu.freeMb} MB libres de ${report.gpu.totalMb} MB`
      : "Tarjeta gráfica: no detectada (nvidia-smi no responde)",
  );
  out.push(`RAM: ${report.ram.freeMb} MB libres de ${report.ram.totalMb} MB`);
  out.push(
    `Motor (${report.engine.name === "lms" ? "LM Studio, lms" : "llama-server"}): ${report.engine.version ?? "no encontrado"}`,
  );
  out.push(`Node: ${report.node}`);
  out.push(`Duración: ${(report.durationMs / 1000).toFixed(1)} s`);
  return out.join("\n");
}

/** Real dependencies for this PC. Deep checks are left to the caller. */
export function defaultDiagnoseDeps(
  overrides: Partial<DiagnoseDeps> = {},
): DiagnoseDeps {
  const programs = {
    "nvidia-smi": join(
      process.env.SystemRoot ?? "C:\\Windows",
      "System32",
      "nvidia-smi.exe",
    ),
    lms: join(homedir(), ".lmstudio", "bin", "lms.exe"),
  };
  return {
    modelsDir: join(homedir(), "LedgerHarbour-Models"),
    readText: (path) => readFile(path, "utf8"),
    size: async (path) => {
      try {
        const info = await stat(path);
        return info.isFile() ? info.size : null;
      } catch {
        return null;
      }
    },
    chunks: (path) => createReadStream(path, { highWaterMark: 4 << 20 }),
    run: (program, args) =>
      new Promise((resolve, reject) =>
        execFile(
          programs[program],
          args,
          { encoding: "utf8", windowsHide: true, timeout: 20000 },
          (error, stdout) => (error ? reject(error) : resolve(stdout)),
        ),
      ),
    memory: () => ({ totalBytes: totalmem(), freeBytes: freemem() }),
    nodeVersion: process.version,
    now: () => Date.now(),
    ...overrides,
  };
}
