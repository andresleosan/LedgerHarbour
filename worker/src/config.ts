import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { claimRequestSchema } from "./contract.ts";
import type { WorkerConfig } from "./types.ts";
const name = z.string().trim().min(1);
const body = z.record(z.string(), z.unknown());
const local = z
  .url({ protocol: /^https?$/, hostname: /^(localhost|127\.0\.0\.1)$/ })
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password && !url.search && !url.hash;
  });
const schema = z.strictObject({
  serverUrl: z
    .url({ protocol: /^https$/ })
    .refine((value) => new URL(value).origin === value.replace(/\/$/, "")),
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
    }),
  }),
  runtime: z.strictObject({
    manage: z.boolean(),
    command: name,
    args: z.array(z.string()),
    healthUrl: local,
    minFreeVramMb: z.int().nonnegative(),
    minTokensPerSecond: z.number().nonnegative(),
    startTimeoutSeconds: z.int().positive(),
  }),
});
export function loadConfig(path: string): WorkerConfig {
  const config = schema.parse(
    JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")),
  );
  return {
    ...config,
    tokenFile: resolve(dirname(path), config.tokenFile),
    dataDir: resolve(dirname(path), config.dataDir),
  };
}
export function readToken(config: WorkerConfig) {
  const token = readFileSync(config.tokenFile, "utf8").trim();
  if (!/^\S{43,}$/.test(token)) throw new Error("Invalid reader token");
  return token;
}
