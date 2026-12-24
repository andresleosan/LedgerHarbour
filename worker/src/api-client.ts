import { createHash } from "node:crypto";
import { z } from "zod";
import {
  CLAIM_WAIT_MAX_MS,
  OPTIONAL_OUTPUT_FIELDS,
  OPTIONAL_WARNING_CODES,
  READER_ACCEPTS_HEADER,
  READER_FEATURES,
  READER_SUPPORTS_HEADER,
  WORKER_CONTRACT_VERSION,
  claimResponseSchema,
  heartbeatRequestSchema,
  heartbeatResponseSchema,
  resultRequestSchema,
  type ClaimedJob,
  type OptionalOutputField,
  type OptionalWarningCode,
  type ResultRequest,
  type WorkerJobKind,
} from "./contract.ts";
import { isAllowedServerUrl } from "./config.ts";
import type { JobFile, WorkerConfig } from "./types.ts";

export class ServerError extends Error {
  readonly name = "ServerError";
  constructor(readonly status: number) {
    super(`server ${status}`);
  }
}
/** The app sent something that is neither a PDF nor a JPEG. */
class WrongTypeError extends ServerError {
  constructor() {
    super(502);
  }
}
export class ContractMismatchError extends Error {
  readonly name = "ContractMismatchError";
  constructor() {
    super("contract mismatch");
  }
}
export interface ServerClient {
  ping(): Promise<void>;
  claim(
    kinds: readonly WorkerJobKind[],
    waitMs: number,
    signal?: AbortSignal,
  ): Promise<ClaimedJob | null>;
  input(jobId: string, signal?: AbortSignal): Promise<JobFile>;
  heartbeat(
    jobId: string,
    progress?: { page: number; pages: number },
  ): Promise<boolean>;
  result(
    jobId: string,
    body: ResultRequest,
  ): Promise<"ok" | "lease_lost" | "invalid_output">;
}
export interface ServerClientOptions {
  sleep?(ms: number): Promise<void>;
  /** Added to the claim wait; also the limit for every other request. */
  requestTimeoutMs?: number;
  /** 0 to 1: how much of the extra wait each retry adds, so it is not always the same. None by default. */
  random?(): number;
  now?(): number;
}
/** The file as the app sent it, and the file as the reader read it: SHA-256 in hex. An older app sends and reads neither. */
export const CONTENT_SHA256_HEADER = "x-content-sha256";
export const INPUT_SHA256_HEADER = "x-input-sha256";
/** No new try to download starts later than this: the job is lent for two minutes. */
const INPUT_WITHIN_MS = 75_000;
export const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const RETRY_MS = [1000, 2000, 4000];
/** Claims whose accepted fields are remembered; far more than are ever in hand at once. */
const MAX_REMEMBERED_CLAIMS = 50;

type Optional = OptionalOutputField | OptionalWarningCode;
/** The optional output fields and warning codes a claim answer announces; none from an app that sends no header. Unknown names are ignored. */
export function acceptedFields(headers: Headers): ReadonlySet<Optional> {
  const announced = (headers.get(READER_ACCEPTS_HEADER) ?? "").split(",").map((name) => name.trim().toLowerCase());
  return new Set([...OPTIONAL_OUTPUT_FIELDS, ...OPTIONAL_WARNING_CODES].filter((field) => announced.includes(field.toLowerCase())));
}

/** The body as this app accepts it: without the optional output fields it did not announce, nor the warning codes it would refuse. */
export function withoutUnaccepted(body: ResultRequest, accepted: ReadonlySet<Optional>): ResultRequest {
  if (!body.ok || !body.output || typeof body.output !== "object" || Array.isArray(body.output)) return body;
  const output = { ...(body.output as Record<string, unknown>) };
  for (const field of OPTIONAL_OUTPUT_FIELDS) if (!accepted.has(field)) delete output[field];
  const unknown = OPTIONAL_WARNING_CODES.filter((code) => !accepted.has(code));
  if (Array.isArray(output.warnings) && unknown.length)
    output.warnings = output.warnings.map((warning: { code?: unknown }) =>
      unknown.some((code) => code === warning?.code) ? { field: "document", code: "readers_disagree" } : warning,
    );
  return { ok: true, output };
}

const pingSchema = z.object({ contractVersion: z.int() });
const emptySchema = z.object({});

export function createServerClient(
  config: Pick<WorkerConfig, "serverUrl" | "workerId">,
  token: string,
  fetchImpl: typeof fetch = fetch,
  options: ServerClientOptions = {},
): ServerClient {
  if (!isAllowedServerUrl(config.serverUrl))
    throw new Error("Server url must be https");
  const base = config.serverUrl.replace(/\/$/, "") + "/api/worker/v1/";
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const timeoutMs = options.requestTimeoutMs ?? 30_000;
  // What the app accepted when it handed each job over. Kept until the result is settled, because
  // the loop may call result() again for the same job.
  const accepts = new Map<string, ReadonlySet<Optional>>();
  /** What was read for each job, said with its result: the app refuses the reading of another file. */
  const inputs = new Map<string, string>();
  const now = options.now ?? Date.now;
  const pause = (attempt: number) => sleep(Math.round(RETRY_MS[attempt] * (1 + 0.5 * (options.random?.() ?? 0))));
  const job = (id: string, action: string) =>
    `jobs/${encodeURIComponent(id)}/${action}`;

  async function call(
    path: string,
    init: { method: "GET" | "POST"; body?: unknown; signal?: AbortSignal; headers?: Record<string, string> },
    limitMs = timeoutMs,
  ) {
    const timeout = AbortSignal.timeout(limitMs);
    const response = await fetchImpl(base + path, {
      method: init.method,
      redirect: "error",
      cache: "no-store",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Worker-Id": config.workerId,
        ...(init.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
        ...init.headers,
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
    });
    if (response.status === 426) {
      await response.body?.cancel();
      throw new ContractMismatchError();
    }
    return response;
  }
  async function json<T>(response: Response, schema: z.ZodType<T>) {
    let value: unknown;
    try {
      value = await response.json();
    } catch {
      throw new ServerError(502);
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw new ServerError(502);
    return parsed.data;
  }
  async function fail(response: Response): Promise<never> {
    await response.body?.cancel().catch(() => undefined);
    throw new ServerError(response.status);
  }
  async function readLimited(response: Response) {
    const declared = Number(response.headers.get("content-length"));
    if (declared > MAX_INPUT_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      throw new ServerError(413);
    }
    if (!response.body) return new Uint8Array();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_INPUT_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new ServerError(413);
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, at);
      at += chunk.byteLength;
    }
    return bytes;
  }

  async function download(jobId: string, signal?: AbortSignal): Promise<JobFile> {
    const response = await call(job(jobId, "input"), {
      method: "GET",
      signal,
    });
    if (!response.ok) await fail(response);
    const mimeType = (response.headers.get("content-type") ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    if (mimeType !== "application/pdf" && mimeType !== "image/jpeg") {
      await response.body?.cancel().catch(() => undefined);
      throw new WrongTypeError();
    }
    const bytes = await readLimited(response);
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const sent = response.headers.get(CONTENT_SHA256_HEADER);
    if (sent !== null && sent.trim().toLowerCase() !== sha256) throw new ServerError(502);
    inputs.delete(jobId);
    inputs.set(jobId, sha256);
    if (inputs.size > MAX_REMEMBERED_CLAIMS) inputs.delete(inputs.keys().next().value!);
    return { bytes, mimeType };
  }

  return {
    async ping() {
      const response = await call("ping", { method: "GET" });
      if (!response.ok) await fail(response);
      const { contractVersion } = await json(response, pingSchema);
      if (contractVersion !== WORKER_CONTRACT_VERSION)
        throw new ContractMismatchError();
    },
    async claim(kinds, waitMs, signal) {
      const wait = Math.max(0, Math.min(CLAIM_WAIT_MAX_MS, Math.floor(waitMs)));
      const response = await call(
        "claim",
        {
          method: "POST",
          signal,
          // In a header because an older app refuses an unknown body field; it ignores this.
          headers: { [READER_SUPPORTS_HEADER]: READER_FEATURES.join(",") },
          body: {
            contractVersion: WORKER_CONTRACT_VERSION,
            workerId: config.workerId,
            kinds: [...kinds],
            waitMs: wait,
          },
        },
        wait + timeoutMs,
      );
      if (!response.ok) await fail(response);
      const claimed = (await json(response, claimResponseSchema)).job;
      if (claimed) {
        accepts.delete(claimed.id);
        accepts.set(claimed.id, acceptedFields(response.headers));
        if (accepts.size > MAX_REMEMBERED_CLAIMS) accepts.delete(accepts.keys().next().value!);
      }
      return claimed;
    },
    async input(jobId, signal) {
      const started = now();
      for (let attempt = 0; ; attempt++) {
        try {
          return await download(jobId, signal);
        } catch (error) {
          signal?.throwIfAborted();
          // A cut, a server in trouble or a file that came altered: asked again. Anything else is an answer.
          const passing = error instanceof ServerError ? error.status >= 500 || error.status === 429 || error.status === 408 : !(error instanceof ContractMismatchError);
          if (!passing || error instanceof WrongTypeError || attempt >= RETRY_MS.length || now() - started > INPUT_WITHIN_MS) throw error;
          await pause(attempt);
          signal?.throwIfAborted();
        }
      }
    },
    async heartbeat(jobId, progress) {
      const body = heartbeatRequestSchema.safeParse(
        progress ? { progress } : {},
      );
      const response = await call(job(jobId, "heartbeat"), {
        method: "POST",
        body: body.success ? body.data : {},
      });
      if (response.status === 409) {
        await response.body?.cancel().catch(() => undefined);
        return false;
      }
      if (!response.ok) await fail(response);
      await json(response, heartbeatResponseSchema);
      return true;
    },
    async result(jobId, body) {
      const payload = withoutUnaccepted(resultRequestSchema.parse(body), accepts.get(jobId) ?? new Set());
      const read = payload.ok ? inputs.get(jobId) : undefined;
      const headers = read === undefined ? undefined : { [INPUT_SHA256_HEADER]: read };
      const settle = <T>(answer: T) => (accepts.delete(jobId), inputs.delete(jobId), answer);
      for (let attempt = 0; ; attempt++) {
        try {
          const response = await call(job(jobId, "result"), {
            method: "POST",
            body: payload,
            headers,
          });
          if (response.status === 409) {
            await response.body?.cancel().catch(() => undefined);
            return settle("lease_lost");
          }
          if (response.status === 422) {
            await response.body?.cancel().catch(() => undefined);
            return settle("invalid_output");
          }
          if (response.status === 413) {
            // Too large is final: sending it again would be refused again. The job is told it
            // failed instead, once, so the app can give it back without waiting for the lease.
            await response.body?.cancel().catch(() => undefined);
            if (!payload.ok) throw new ServerError(413);
            const failed = await call(job(jobId, "result"), {
              method: "POST",
              body: { ok: false, failure: "invalid_answer" },
            });
            await failed.body?.cancel().catch(() => undefined);
            return settle(failed.status === 409 ? "lease_lost" : "invalid_output");
          }
          if (!response.ok) await fail(response);
          await json(response, emptySchema);
          return settle("ok");
        } catch (error) {
          const retry =
            !(error instanceof ContractMismatchError) &&
            (!(error instanceof ServerError) || error.status >= 500) &&
            attempt < RETRY_MS.length;
          if (!retry) throw error;
          await pause(attempt);
        }
      }
    },
  };
}
