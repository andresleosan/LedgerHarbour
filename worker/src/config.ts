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
const runtime = z
  .strictObject({
    manage: z.boolean(),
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
  })
  .refine(
    (r) =>
      r.fullGpuFreeVramMb === undefined ||
      r.fullGpuFreeVramMb >= r.minFreeVramMb,
    "fullGpuFreeVramMb below minFreeVramMb",
  )
  .refine((r) => !r.manage || r.lmstudio, "manage needs lmstudio");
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
      /** Longest one model request may take; reading a page image is the slow case. */
      requestTimeoutSeconds: z.int().min(30).max(3600).optional(),
    }),
  }),
  runtime,
  /** What may leave this PC. Absent means local only. */
  egress: egressConfigSchema.optional(),
});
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
