// A pretend LedgerHarbour app on 127.0.0.1 that speaks /api/worker/v1/ and
// checks every request it receives and every answer it gives against the contract.
import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  OPTIONAL_OUTPUT_FIELDS,
  READER_ACCEPTS_HEADER,
  WORKER_CONTRACT_VERSION,
  WORKER_JOB_KINDS,
  claimRequestSchema,
  claimResponseSchema,
  heartbeatRequestSchema,
  heartbeatResponseSchema,
  invoiceReadingSchema,
  lineProposalOutputSchema,
  outputSchemaFor,
  resultRequestSchema,
  type ClaimedJob,
  type LineProposalInput,
  type ResultRequest,
  type WorkerJobKind,
} from "../../src/contract.ts";

export type NewJob =
  | { kind: "line_proposal"; input: LineProposalInput }
  | { kind: "invoice_read" | "statement_read"; file: { bytes: Uint8Array; mimeType: "application/pdf" | "image/jpeg" } };
type Queued = NewJob & { id: string };

export interface FakeApp {
  url: string;
  token: string;
  workerId: string;
  enqueue(job: NewJob): string;
  /** The delivered result of a job, once it arrives. */
  outcome(id: string): Promise<ResultRequest>;
  /** Requests refused because they broke the contract or lacked the token. */
  refused: string[];
  heartbeats(id: string): number;
  /** The next downloads are cut half way, or arrive with a byte changed. */
  spoilInputs(how: ("cut" | "altered")[]): void;
  close(): Promise<void>;
}

/** `old`: an app deployed before the optional output fields: announces nothing and refuses them. */
export async function startFakeApp(token = "t".repeat(43), workerId = "pc-test", old = false): Promise<FakeApp> {
  const schemaOf = (kind: WorkerJobKind) =>
    old && kind === "line_proposal"
      ? lineProposalOutputSchema.omit({ agreement: true })
      : old && kind === "invoice_read"
        ? invoiceReadingSchema.omit({ checks: true, paper: true })
        : outputSchemaFor(kind);
  const queue: Queued[] = [];
  const leased = new Map<string, Queued & { attempt: number }>();
  const results = new Map<string, ResultRequest>();
  const waiting = new Map<string, (r: ResultRequest) => void>();
  const beats = new Map<string, number>();
  const refused: string[] = [];
  let spoiled: ("cut" | "altered")[] = [];
  const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

  const body = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "null") as unknown;
  };
  const json = (res: ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(value));
  };
  const server = createServer(async (req, res) => {
    const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    try {
      if (req.headers.authorization !== `Bearer ${token}`) {
        refused.push("unauthorized " + path);
        return json(res, 401, { error: { code: "UNAUTHORIZED" } });
      }
      if (!path.startsWith("/api/worker/v1/")) return json(res, 404, { error: { code: "NOT_FOUND" } });
      const route = path.slice("/api/worker/v1/".length);
      if (route === "ping" && req.method === "GET")
        return json(res, 200, { contractVersion: WORKER_CONTRACT_VERSION });
      if (req.headers["x-worker-id"] !== workerId) {
        refused.push("worker id " + path);
        return json(res, 400, { error: { code: "WORKER_ID" } });
      }
      if (route === "claim" && req.method === "POST") {
        const claim = claimRequestSchema.parse(await body(req));
        if (!old) res.setHeader(READER_ACCEPTS_HEADER, OPTIONAL_OUTPUT_FIELDS.join(","));
        if (claim.workerId !== workerId || claim.contractVersion !== WORKER_CONTRACT_VERSION)
          return json(res, 426, {});
        const pick = () =>
          WORKER_JOB_KINDS.filter((k) => claim.kinds.includes(k))
            .map((k) => queue.findIndex((j) => j.kind === k))
            .find((i) => i >= 0);
        let at = pick();
        if (at === undefined && claim.waitMs > 0) {
          await new Promise((done) => setTimeout(done, Math.min(claim.waitMs, 40)));
          at = pick();
        }
        if (at === undefined) return json(res, 200, claimResponseSchema.parse({ job: null }));
        const [next] = queue.splice(at, 1);
        leased.set(next.id, { ...next, attempt: 1 });
        const job: ClaimedJob =
          next.kind === "line_proposal"
            ? { id: next.id, kind: next.kind, attempt: 1, leaseMs: 120_000, input: next.input }
            : { id: next.id, kind: next.kind, attempt: 1, leaseMs: 120_000, input: { mimeType: next.file.mimeType } };
        return json(res, 200, claimResponseSchema.parse({ job }));
      }
      const m = /^jobs\/([0-9a-f-]{36})\/(input|heartbeat|result)$/.exec(route);
      const job = m ? leased.get(m[1]) : undefined;
      if (!m || !job) return json(res, 409, { error: { code: "LEASE_LOST" } });
      if (m[2] === "input" && req.method === "GET") {
        if (job.kind === "line_proposal") return json(res, 404, {});
        const file = Buffer.from(job.file.bytes);
        res.writeHead(200, { "Content-Type": job.file.mimeType, "Content-Length": file.byteLength, ...(old ? {} : { "X-Content-SHA256": sha256(file) }) });
        const how = spoiled.shift();
        if (how === "cut") return void res.write(file.subarray(0, file.length >> 1), () => res.destroy());
        if (how === "altered") file[file.length >> 1] ^= 1;
        return res.end(file);
      }
      if (m[2] === "heartbeat" && req.method === "POST") {
        heartbeatRequestSchema.parse(await body(req));
        beats.set(job.id, (beats.get(job.id) ?? 0) + 1);
        return json(res, 200, heartbeatResponseSchema.parse({ leaseMs: 120_000 }));
      }
      if (m[2] === "result" && req.method === "POST") {
        const result = resultRequestSchema.parse(await body(req));
        if (!old && result.ok && job.kind !== "line_proposal" && req.headers["x-input-sha256"] !== sha256(job.file.bytes)) {
          refused.push("another input " + job.kind);
          return json(res, 422, { error: { code: "INVALID_OUTPUT" } });
        }
        if (result.ok && !schemaOf(job.kind).safeParse(result.output).success) {
          refused.push("invalid output " + job.kind);
          return json(res, 422, { error: { code: "INVALID_OUTPUT" } });
        }
        leased.delete(job.id);
        results.set(job.id, result);
        waiting.get(job.id)?.(result);
        return json(res, 200, {});
      }
      return json(res, 405, {});
    } catch {
      refused.push("malformed " + path);
      return json(res, 400, { error: { code: "INVALID" } });
    }
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    token,
    workerId,
    refused,
    enqueue(job) {
      const id = randomUUID();
      queue.push({ ...job, id });
      return id;
    },
    outcome(id) {
      const done = results.get(id);
      if (done) return Promise.resolve(done);
      return new Promise((resolve) => waiting.set(id, resolve));
    },
    spoilInputs: (how) => void (spoiled = [...how]),
    heartbeats: (id) => beats.get(id) ?? 0,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}
