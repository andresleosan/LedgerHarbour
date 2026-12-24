// Whether the engine and the models on this disk are the ones the reader was using. They live in folders of other
// programs, which may update or replace them. The first time each file is seen its size, date and SHA-256 are written
// down; it is read again only when its size or date change. A change stops nothing: it is told, and the model goes
// through its test before it is used.
import { createHash } from "node:crypto";
import { mkdir, open, readFile, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { z } from "zod";
import { nodeEgressFs, writeAtomic } from "../egress/fs.ts";
import type { Logger } from "../types.ts";

export const FINGERPRINTS_FILE = "huellas-modelos.json";
/** How long a change stays on show. */
export const SHOWN_MS = 7 * 24 * 3600_000;
const CHUNK_BYTES = 4 * 1024 * 1024;
const BUSY_WAIT_MS = 1_000;

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const fileSchema = z.strictObject({
  schema: z.literal("lh-reader-fingerprints/1"),
  files: z.record(
    z.string(),
    z.strictObject({
      size: z.number().nonnegative(),
      modifiedMs: z.number(),
      sha256,
      /** Last time it was found to be another file, and whether it has been loaded and tested since. */
      changed: z.strictObject({ at: z.iso.datetime(), from: sha256, tested: z.boolean() }).optional(),
    }),
  ),
});
type Saved = z.infer<typeof fileSchema>;

/** One model, or the engine, with the name the person knows it by. */
export interface WatchedModel {
  name: string;
  files: string[];
}
export interface ModelNotice {
  name: string;
  /** missing: a file is not there. changed: it is another one; `tested`, and it has loaded and answered since. */
  state: "missing" | "changed" | "tested";
  at: string | null;
}
export interface ModelWatch {
  /** Looks at every file, and reads whole the new ones and those that changed. Never throws. */
  check(): Promise<void>;
  /** These files have just been loaded and have answered. */
  loaded(files: readonly string[]): void;
  notices(): ModelNotice[];
  stop(): Promise<void>;
}
export interface ModelWatchOptions {
  dataDir: string;
  models(): WatchedModel[];
  log: Logger;
  /** While true no file is read: the disk belongs to the job in hand. */
  busy?(): boolean;
  /** Told about each file that is another one. */
  onChange?(file: string): void;
  now?(): number;
}

/** Every part of a split model, given the first. */
export function partsOf(path: string): string[] {
  const m = /^(.+-)(\d{5})(-of-)(\d{5})(\.gguf)$/i.exec(path);
  if (!m || Number(m[4]) > 100) return [path];
  return Array.from({ length: Number(m[4]) }, (_, i) => m[1] + String(i + 1).padStart(5, "0") + m[3] + m[4] + m[5]);
}

export function createModelWatch(options: ModelWatchOptions): ModelWatch {
  const { log } = options;
  const now = options.now ?? Date.now;
  const target = join(options.dataDir, FINGERPRINTS_FILE);
  const known = new Map<string, Saved["files"][string]>();
  const missing = new Set<string>();
  const stopped = new AbortController();
  let opened: Promise<void> | null = null;
  let running: Promise<void> | null = null;

  async function load() {
    try {
      for (const [path, entry] of Object.entries(fileSchema.parse(JSON.parse(await readFile(target, "utf8"))).files)) known.set(path, entry);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") log.warn("fingerprints_file_invalid");
    }
  }
  let writes: Promise<void> = Promise.resolve();
  function save() {
    writes = writes.then(async () => {
      const body: Saved = { schema: "lh-reader-fingerprints/1", files: Object.fromEntries(known) };
      try {
        await mkdir(options.dataDir, { recursive: true, mode: 0o700 });
        await writeAtomic(nodeEgressFs, `${target}.${process.pid}.tmp`, target, JSON.stringify(body, null, 2) + "\n");
      } catch {
        log.warn("fingerprints_write_failed");
      }
    });
    return writes;
  }
  async function look(path: string) {
    const info = await stat(path).catch(() => null);
    return info?.isFile() ? { size: info.size, modifiedMs: Math.round(info.mtimeMs) } : null;
  }
  async function fingerprint(path: string) {
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(CHUNK_BYTES);
    const file = await open(path, "r");
    try {
      for (;;) {
        while (options.busy?.() && !stopped.signal.aborted) await new Promise((done) => setTimeout(done, BUSY_WAIT_MS));
        stopped.signal.throwIfAborted();
        const { bytesRead } = await file.read(buffer, 0, CHUNK_BYTES);
        if (!bytesRead) return hash.digest("hex");
        hash.update(buffer.subarray(0, bytesRead));
      }
    } finally {
      await file.close();
    }
  }
  async function checkFile(path: string) {
    const seen = await look(path);
    if (!seen) {
      if (!missing.has(path)) log.warn("model_file_missing");
      missing.add(path);
      return;
    }
    missing.delete(path);
    const before = known.get(path);
    if (before && before.size === seen.size && before.modifiedMs === seen.modifiedMs) return;
    const sha = await fingerprint(path);
    const after = await look(path);
    // Still being written: the next look finds it finished.
    if (!after || after.size !== seen.size || after.modifiedMs !== seen.modifiedMs) return;
    const other = before !== undefined && before.sha256 !== sha;
    const changed = other ? { at: new Date(now()).toISOString(), from: before.sha256, tested: false } : before?.changed;
    known.set(path, { ...seen, sha256: sha, ...(changed ? { changed } : {}) });
    await save();
    if (!other) return;
    log.warn("model_file_changed");
    options.onChange?.(path);
  }
  const paths = (model: WatchedModel) => model.files.map((file) => resolve(file));

  return {
    check() {
      running ??= (async () => {
        try {
          await (opened ??= load());
          for (const path of new Set(options.models().flatMap(paths))) {
            stopped.signal.throwIfAborted();
            await checkFile(path).catch(() => stopped.signal.aborted || log.warn("fingerprint_failed"));
          }
        } catch {
          // Stopping, or nothing to look at: the next start looks again.
        }
      })().finally(() => {
        running = null;
      });
      return running;
    },
    loaded(files) {
      for (const file of files) {
        const entry = known.get(resolve(file));
        if (!entry?.changed || entry.changed.tested) continue;
        entry.changed.tested = true;
        void save();
      }
    },
    notices() {
      return options.models().flatMap((model): ModelNotice[] => {
        const name = model.name.slice(0, 80);
        const files = paths(model);
        if (files.some((file) => missing.has(file))) return [{ name, state: "missing", at: null }];
        const changes = files.flatMap((file) => known.get(file)?.changed ?? []).filter(({ at }) => now() - Date.parse(at) < SHOWN_MS);
        if (!changes.length) return [];
        const at = changes.map((change) => change.at).sort().at(-1)!;
        return [{ name, state: changes.every((change) => change.tested) ? "tested" : "changed", at }];
      });
    },
    async stop() {
      stopped.abort();
      await running;
      await writes;
    },
  };
}

/** The name of a model file for a person: without its folder, part number or extension. */
export const modelFileName = (path: string) => basename(path.replaceAll("\\", "/")).replace(/(-0+1-of-\d+)?\.gguf$/i, "");
