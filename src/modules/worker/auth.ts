import { createHash, timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";

import type { WorkerJobKind } from "./contract";

/**
 * LH-082: who may use the local reader's routes. Two values in the environment switch them on: the SHA-256 of the reader's
 * token (`WORKER_TOKEN_SHA256`, lowercase hex) and the host name the reader reaches the app by (`WORKER_HOST`, the tailnet
 * name, with its port when it is not the default). Without both, every route answers 404 as if it did not exist.
 */
export type WorkerAccess = "ok" | "off" | "denied";
/** The two values the gate reads; `process.env` by default. */
export type WorkerEnv = Readonly<Record<string, string | undefined>>;

const HASH = /^[0-9a-f]{64}$/;
// A host name with an optional port; anything else (a path, credentials, spaces) never equals a Host header.
const HOST = /^[a-z0-9.-]+(:\d{2,5})?$/;
// The reader's token is 32 random bytes in base64url (43 characters); a little room either side, never an unbounded hash input.
const TOKEN = /^[A-Za-z0-9_-]{32,128}$/;

function configured(env: WorkerEnv): { hash: string; host: string } | null {
  const hash = env.WORKER_TOKEN_SHA256?.trim().toLowerCase() ?? "";
  const host = env.WORKER_HOST?.trim().toLowerCase() ?? "";
  if (!HASH.test(hash) || !HOST.test(host)) return null;
  return { hash, host };
}

/** True when the reader's token hash and host are both set and well formed. */
export function workerConfigured(env: WorkerEnv = process.env): boolean {
  return configured(env) !== null;
}

export function workerAccess(request: Request, env: WorkerEnv = process.env): WorkerAccess {
  const config = configured(env);
  if (!config) return "off";
  // Only the Host the request came in by: a forwarded host header is whatever the caller wrote.
  const host = request.headers.get("host")?.trim().toLowerCase() ?? "";
  if (host !== config.host) return "off";
  const match = /^Bearer ([^\s]+)$/.exec(request.headers.get("authorization")?.trim() ?? "");
  if (!match || !TOKEN.test(match[1])) return "denied";
  const given = Buffer.from(createHash("sha256").update(match[1], "utf8").digest("hex"), "utf8");
  const expected = Buffer.from(config.hash, "utf8");
  return given.length === expected.length && timingSafeEqual(given, expected) ? "ok" : "denied";
}

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** A JSON answer of a worker route; never cached. */
export function workerJson(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export function workerError(code: string, status: number): NextResponse {
  return workerJson({ error: { code } }, status);
}

/** The refusal for a request that may not use the worker routes, or null when it may. */
export function workerGate(request: Request, env: WorkerEnv = process.env): NextResponse | null {
  const access = workerAccess(request, env);
  if (access === "off") return workerError("NOT_FOUND", 404);
  if (access === "denied") return workerError("UNAUTHORIZED", 401);
  return null;
}

/** The worker id a job route carries in `X-Worker-Id`, or null when it is missing or malformed. */
export function workerIdOf(request: Request): string | null {
  const value = request.headers.get("x-worker-id")?.trim() ?? "";
  return /^[a-z0-9-]{3,40}$/.test(value) ? value : null;
}

/** A job id as the queue makes them; anything else is refused before it reaches the store. */
export function isWorkerJobId(value: string): boolean {
  return /^[0-9a-f-]{36}$/.test(value);
}

export type WorkerBody = { ok: true; value: unknown } | { ok: false; reason: "too_large" | "invalid" };

/** A JSON body of at most `maxBytes`, read without ever holding more than that. */
export async function readWorkerBody(request: Request, maxBytes: number): Promise<WorkerBody> {
  const length = request.headers.get("content-length")?.trim();
  if (length && (!/^\d+$/.test(length) || Number(length) > maxBytes)) return { ok: false, reason: /^\d+$/.test(length) ? "too_large" : "invalid" };
  if (!request.body) return { ok: false, reason: "invalid" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, reason: "too_large" };
    }
    chunks.push(value);
  }
  try {
    return { ok: true, value: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown };
  } catch {
    return { ok: false, reason: "invalid" };
  }
}

/** The only fields a worker route logs: never a token, a document's content or the reader's answer. */
export function logWorkerRoute(route: string, fields: { jobId?: string; kind?: WorkerJobKind; status: number }): void {
  console.info("worker route", JSON.stringify({ route, ...fields }));
}
