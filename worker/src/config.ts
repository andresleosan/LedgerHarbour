import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { claimRequestSchema } from "./contract.ts";
import { egressConfigSchema, parseEgressConfig } from "./egress/config.ts";
import type { ReaderConfig, WorkerConfig } from "./types.ts";
const name = z.string().trim().min(1);
const body = z.record(z.string(), z.unknown());
const loopback = /^(localhost|127\.0\.0\.1)$/;
const local = z
  .url({ protocol: /^https?$/, hostname: loopback })
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
  });
/** https, or plain http only to this machine for local tests. */
export function isAllowedServerUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    (url.protocol === "https:" ||
      (url.protocol === "http:" && loopback.test(url.hostname))) &&
    url.origin === value.replace(/\/$/, "")
  );
}
const ratio = z.number().gt(0).max(1);
/**
 * Extra llama-server arguments may only tune speed: a short ALLOW list, never a
 * deny list (new engine versions add flags such as --rpc that would send work or
 * data elsewhere). Where it listens, what it exposes or writes, the model and the
 * memory placement stay fixed by the reader. Values are short plain words or
 * numbers: never paths or addresses.
 */
const ALLOWED_SERVER_ARGS: Record<string, boolean> = {
  // flag: takes a value
  "-t": true, "--threads": true, "-tb": true, "--threads-batch": true,
  "-b": true, "--batch-size": true, "-ub": true, "--ubatch-size": true,
  "-fa": true, "--flash-attn": true, "--load-mode": true,
  "-ctk": true, "--cache-type-k": true, "-ctv": true, "--cache-type-v": true,
  "--prio": true, "--poll": true, "--numa": true,
  "--mlock": false, "--no-mmap": false, "-nkvo": false, "--no-kv-offload": false,
};
const SERVER_ARG_VALUE = /^[A-Za-z0-9_.-]{1,32}$/;
export function allowedServerArgs(args: readonly string[]) {
  for (let i = 0; i < args.length; i++) {
    const [flag, inline] = args[i].split(/=(.*)/s, 2);
    if (!(flag in ALLOWED_SERVER_ARGS)) return false;
    if (!ALLOWED_SERVER_ARGS[flag]) {
      if (inline !== undefined) return false;
      continue;
    }
    const value = inline ?? args[++i];
    if (value === undefined || !SERVER_ARG_VALUE.test(value)) return false;
  }
  return true;
}
const llamaServer = z.strictObject({
  executable: name,
  libraryDirs: z.array(name).default([]),
  model: name,
  mmproj: name.optional(),
  contextLength: z.int().min(2048).default(32768),
  expertLayers: z.int().positive(),
  vramBaseMb: z.int().positive(),
  vramPerLayerMb: z.int().positive(),
  vramMarginMb: z.int().nonnegative(),
});
const runtime = z
  .strictObject({
    manage: z.boolean(),
    engine: z.enum(["lmstudio", "llama-server"]).default("lmstudio"),
    command: name,
    args: z.array(z.string()),
    healthUrl: local,
    minFreeVramMb: z.int().nonnegative(),
    fullGpuFreeVramMb: z.int().nonnegative().optional(),
    allowCpu: z.boolean().default(false),
    gpuOffload: z
      .strictObject({ partial: ratio, full: ratio })
      .default({ partial: 0.15, full: 0.8 }),
    minTokensPerSecond: z.number().nonnegative(),
    startTimeoutSeconds: z.int().positive(),
    lmstudio: z
      .strictObject({
        modelKey: name,
        publisher: name,
        quantization: name,
        contextLength: z.int().min(512).default(8192),
        ttlSeconds: z.int().positive().default(600),
      })
      .optional(),
    llamaServer: llamaServer.optional(),
  })
  .refine(
    (r) =>
      r.fullGpuFreeVramMb === undefined ||
      r.fullGpuFreeVramMb >= r.minFreeVramMb,
    "fullGpuFreeVramMb below minFreeVramMb",
  )
  .refine(
    (r) => !r.manage || (r.engine === "llama-server" ? r.llamaServer : r.lmstudio),
    "manage needs the engine's settings (lmstudio or llamaServer)",
  )
  .refine(
    (r) => r.engine !== "llama-server" || allowedServerArgs(r.args),
    "llama-server args may only be speed settings (threads, batch, flash-attn, cache types, mlock/mmap): never where it listens, what it exposes or writes, or the model and memory it uses",
  );
/** Files of the OCR model: it copies text and cannot answer as the reader does. */
const OCR_MODEL = /paddle-?ocr/i;
const independentReader = z.strictObject({
  model: name,
  mmproj: name,
  executable: name.optional(),
  libraryDirs: z.array(name).optional(),
  contextLength: z.int().min(4096).default(8192),
  vramMb: z.int().positive().default(2400),
  vramMarginMb: z.int().nonnegative().default(400),
});
const secondReader = z
  .strictObject({
    model: name,
    mmproj: name,
    executable: name.optional(),
    libraryDirs: z.array(name).optional(),
    contextLength: z.int().min(4096).default(8192),
    vramMb: z.int().positive(),
    vramMarginMb: z.int().nonnegative(),
    layers: z.int().positive().optional(),
    vramPerLayerMb: z.int().positive().optional(),
  })
  .refine(
    (r) =>
      (r.layers === undefined) === (r.vramPerLayerMb === undefined) &&
      (r.layers ?? 0) * (r.vramPerLayerMb ?? 0) < r.vramMb,
    "secondReader.layers and vramPerLayerMb go together and their product stays under vramMb",
  );
const matcher = z.strictObject({
  model: name,
  executable: name.optional(),
  libraryDirs: z.array(name).optional(),
  contextLength: z.int().min(2048).default(4096),
  device: z.enum(["cpu", "gpu"]).default("cpu"),
});
const schema = z.strictObject({
  serverUrl: z.string().refine(isAllowedServerUrl),
  workerId: claimRequestSchema.shape.workerId,
  kinds: claimRequestSchema.shape.kinds,
  tokenFile: name,
  dataDir: name,
  roles: z.strictObject({
    reader: z.strictObject({
      baseUrl: local,
      model: name,
      images: z.boolean(),
      extraBody: body,
      thinkingLowBody: body,
      /** Longest one model request may take: on the card the slowest takes under 30 s; past this the engine is stuck. */
      requestTimeoutSeconds: z.int().min(30).max(3600).default(180),
    }),
  }),
  runtime,
  /** Off unless its files are given (see README). */
  independentReader: independentReader.optional(),
  /** Reads every invoice a second time, after the main one. */
  secondReader: secondReader.optional(),
  /** Pairs the two readings of an invoice. */
  matcher: matcher.optional(),
  /** What may leave this PC. Absent means local only. */
  egress: egressConfigSchema.optional(),
})
  .refine(
    (c) => !OCR_MODEL.test([c.runtime.llamaServer?.model, c.runtime.lmstudio?.modelKey, c.roles.reader.model].join(" ")),
    "the OCR model cannot be the main reader: it only copies text",
  )
  .refine(
    (c) => !c.independentReader || (c.runtime.manage && c.runtime.engine === "llama-server"),
    "independentReader needs runtime.engine llama-server, managed",
  )
  .refine(
    (c) => !c.independentReader || c.independentReader.model !== c.runtime.llamaServer?.model,
    "independentReader must be another model, not the main one",
  )
  .refine(
    (c) => (!c.secondReader && !c.matcher) || (c.runtime.manage && c.runtime.engine === "llama-server"),
    "secondReader and matcher need runtime.engine llama-server, managed",
  )
  .refine((c) => {
    const used = [c.runtime.llamaServer?.model, c.secondReader?.model, c.matcher?.model].filter((m) => m !== undefined);
    return new Set(used).size === used.length;
  }, "secondReader and matcher must be other models, not the main one nor each other")
  .refine((c) => !c.secondReader || c.roles.reader.images, "secondReader needs a main reader that sees images")
  .refine((c) => !OCR_MODEL.test(c.secondReader?.model ?? ""), "the OCR model cannot be the second reader: it only copies text");
/**
 * Reads and checks the reader's single configuration file. Relative paths
 * (token, data, exchange and state folders) start at the file's folder.
 */
export function loadConfig(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): ReaderConfig {
  const config = schema.parse(
    JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")),
  );
  const base = dirname(resolve(path));
  return {
    ...config,
    tokenFile: resolve(base, config.tokenFile),
    dataDir: resolve(base, config.dataDir),
    egress: parseEgressConfig(config.egress, base, env),
  };
}
/** The token is never logged nor put in an error message. */
export function readToken(config: Pick<WorkerConfig, "tokenFile">) {
  const token = readFileSync(config.tokenFile, "utf8").trim();
  if (!/^\S{43,}$/.test(token)) throw new Error("Invalid reader token");
  return token;
}
