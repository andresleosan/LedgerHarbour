// Files `run` keeps in dataDir so other commands can see and steer it:
// the status file, the single-instance lock, the pause flag and the stop request.
// None of them ever holds document content, amounts, names or the token.
import { existsSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { WORKER_JOB_KINDS } from "./contract.ts";

export const STATUS_FILE = "estado.json";
export const LOCK_FILE = "lector.lock";
export const PAUSE_FILE = "paused";
export const LOG_FILE = "registro.log";
/** Folder with the encrypted history of jobs (panel/history.ts). */
export const HISTORY_DIR = "historial";
/** Asks a running `run` to end as Ctrl+C would (the tray uses it: a hidden process has no console). */
export const STOP_FILE = "detener";

export const readerStatusSchema = z.strictObject({
  schema: z.literal("lh-reader-status/1"),
  pid: z.int().positive(),
  startedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** Null while running; the time `run` stopped otherwise. */
  stoppedAt: z.iso.datetime().nullable(),
  paused: z.boolean(),
  engine: z.strictObject({
    state: z.enum(["stopped", "starting", "ready"]),
    /** Why the model is not ready (a RuntimeFailure code), or null. */
    reason: z.string().max(40).nullable(),
    device: z.enum(["gpu", "gpu_partial", "cpu"]).nullable(),
  }),
  app: z.strictObject({
    lastContactAt: z.iso.datetime().nullable(),
    ok: z.boolean().nullable(),
    /** "network" or an HTTP status, never a message. */
    failure: z.string().max(40).nullable(),
  }),
  jobs: z
    .array(
      z.strictObject({
        kind: z.enum(WORKER_JOB_KINDS),
        page: z.int().min(1).nullable(),
        pages: z.int().min(1).nullable(),
      }),
    )
    .max(4),
  privacy: z.strictObject({
    mode: z.enum(["local", "hybrid"]),
    approval: z.enum(["each", "auto"]),
  }),
  external: z.strictObject({
    awaitingApproval: z.int().nonnegative(),
    sent: z.int().nonnegative(),
  }),
  /** Quién contesta las consultas y, si falló la última vez, por qué (un código, nunca contenido). */
  responder: z
    .strictObject({
      kind: z.enum(["none", "codex"]),
      problem: z.string().max(40).nullable(),
    })
    .optional(),
  /** Modelos (o el motor) cuyos archivos faltan o ya no son los que se usaban. Falta si todo sigue igual. */
  models: z
    .array(z.strictObject({ name: z.string().max(80), state: z.enum(["missing", "changed", "tested"]), at: z.iso.datetime().nullable() }))
    .optional(),
  /** Anotaciones de la auditoría que esperan en memoria porque no se pudieron escribir. Falta si todo va bien. */
  audit: z.strictObject({ waiting: z.int().nonnegative(), reason: z.enum(["write", "ledger"]) }).optional(),
});
export type ReaderStatus = z.infer<typeof readerStatusSchema>;

export const pausePath = (dataDir: string) => join(dataDir, PAUSE_FILE);
export const isPausedSync = (dataDir: string) => existsSync(pausePath(dataDir));

export async function setPaused(dataDir: string, paused: boolean) {
  if (paused) {
    await fsp.mkdir(dataDir, { recursive: true, mode: 0o700 });
    await fsp.writeFile(pausePath(dataDir), new Date().toISOString() + "\n", { mode: 0o600 });
  } else await fsp.rm(pausePath(dataDir), { force: true });
}

export const stopPath = (dataDir: string) => join(dataDir, STOP_FILE);
export const isStopRequestedSync = (dataDir: string) => existsSync(stopPath(dataDir));
export async function requestStop(dataDir: string, requested: boolean) {
  if (requested) {
    await fsp.mkdir(dataDir, { recursive: true, mode: 0o700 });
    await fsp.writeFile(stopPath(dataDir), new Date().toISOString() + "\n", { mode: 0o600 });
  } else await fsp.rm(stopPath(dataDir), { force: true });
}

/** Written whole to a temporary file and renamed, so a reader never sees half of it. */
export async function writeStatus(dataDir: string, status: ReaderStatus) {
  const body = JSON.stringify(readerStatusSchema.parse(status), null, 2) + "\n";
  const target = join(dataDir, STATUS_FILE);
  const temp = target + "." + process.pid + ".tmp";
  await fsp.writeFile(temp, body, { mode: 0o600 });
  await fsp.rename(temp, target);
}

export async function readStatus(dataDir: string): Promise<ReaderStatus | null> {
  try {
    return readerStatusSchema.parse(
      JSON.parse(await fsp.readFile(join(dataDir, STATUS_FILE), "utf8")),
    );
  } catch {
    return null;
  }
}

/** Whether a process with this id exists on this machine. */
export function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

export class AlreadyRunningError extends Error {
  readonly name = "AlreadyRunningError";
  constructor(readonly pid: number) {
    super("Another reader is running");
  }
}

/** The process id written in the lock, or null when there is no lock. */
export async function lockOwner(dataDir: string): Promise<number | null> {
  const owner = Number((await fsp.readFile(join(dataDir, LOCK_FILE), "utf8").catch(() => "")).trim());
  return Number.isInteger(owner) && owner > 0 ? owner : null;
}

/**
 * Takes the single-instance lock in dataDir. A lock left by a process that no
 * longer exists is taken over. Resolves with the function that releases it.
 */
export async function acquireLock(
  dataDir: string,
  pid = process.pid,
  alive: (pid: number) => boolean = processAlive,
): Promise<() => Promise<void>> {
  await fsp.mkdir(dataDir, { recursive: true, mode: 0o700 });
  const path = join(dataDir, LOCK_FILE);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await fsp.writeFile(path, String(pid) + "\n", { flag: "wx", mode: 0o600 });
      return async () => {
        const owner = Number((await fsp.readFile(path, "utf8").catch(() => "")).trim());
        if (owner === pid) await fsp.rm(path, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const owner = Number((await fsp.readFile(path, "utf8").catch(() => "")).trim());
      if (Number.isInteger(owner) && owner > 0 && owner !== pid && alive(owner))
        throw new AlreadyRunningError(owner);
      // Stale: its process is gone.
      await fsp.rm(path, { force: true });
    }
  }
  throw new Error("Could not take the reader lock");
}
