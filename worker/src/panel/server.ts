// The local page: job history and model choice, served to this PC only.
// It shows financial data, so any other page open in the browser is treated as
// hostile. Nothing here logs the address, a query or any content.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import * as fsp from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { z } from "zod";
import { dayStart } from "../audit/day.ts";
import { WORKER_JOB_KINDS } from "../contract.ts";
import { nodeEgressFs, writeAtomic } from "../egress/fs.ts";
import type { Logger } from "../types.ts";
import { PAGE_CSP, PAGE_HTML } from "./page.ts";
import type { ChooseError, HistoryQuery, PanelBackend } from "./types.ts";

/** Written in dataDir while the page is served, so the tray can open it. */
export const PANEL_FILE = "panel.json";
const MAX_BODY_BYTES = 4096;
/** A key that has opened the page still does for this long: a browser may ask twice. After that it is worth nothing. */
const USED_KEY_MS = 60_000;

export interface PanelOptions {
  backend: PanelBackend;
  dataDir: string;
  log: Logger;
  now?: () => number;
}
export interface Panel {
  /** Opening address, new after each use: the browser writes it down in its history. It carries the secret: never log it. */
  readonly url: string;
  close(): Promise<void>;
}

const FORBIDDEN = "Acceso no permitido. Abre esta página desde el icono de LedgerHarbour, junto al reloj: «Historial y modelos…».\n";

const recordId = z.string().min(1).max(200);
const listQuery = z.strictObject({
  kind: z.enum(WORKER_JOB_KINDS).optional(),
  result: z.enum(["ok", "failed", "not_delivered", "problems"]).optional(),
  text: z.string().trim().max(200).optional(),
  before: recordId.optional(),
  limit: z
    .string()
    .regex(/^\d{1,3}$/)
    .transform(Number)
    .pipe(z.int().min(1).max(200))
    .optional(),
});
const day = z.string().refine((text) => dayStart(text) !== null);
const auditRange = z.strictObject({ from: day.optional(), to: day.optional() });
const auditQuery = auditRange.extend({ before: z.string().regex(/^\d{1,12}$/).transform(Number).optional() });
const idOnly = z.strictObject({ id: recordId });
const clearBody = z.strictObject({ confirm: z.literal(true) });
const chooseBody = z.strictObject({
  kind: z.enum(WORKER_JOB_KINDS),
  modelId: z.string().min(1).max(500),
});
const pauseBody = z.strictObject({ paused: z.boolean() });
const nothing = z.strictObject({});

type ErrorCode = "bad_request" | "not_found" | "method" | "media_type" | "too_large" | "history_key" | "internal" | ChooseError;
class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  constructor(status: number, code: ErrorCode) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

/** Compares digests, so neither the content nor the length shows in the time taken. */
function same(a: string, b: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, "bad_request");
  return result.data;
}

function queryObject(params: URLSearchParams) {
  const entries = [...params];
  if (new Set(entries.map(([key]) => key)).size !== entries.length) throw new HttpError(400, "bad_request");
  return Object.fromEntries(entries);
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  if (Number(request.headers["content-length"] ?? 0) > MAX_BODY_BYTES) throw new HttpError(413, "too_large");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "too_large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "bad_request");
  }
}

/** `file`: the answer is text to be saved with that name, not JSON. */
type Route = { method: "GET" | "POST"; file?: string; run(input: unknown): Promise<unknown> | unknown };

function routes({ status, pause, history, models, audit }: PanelBackend): Record<string, Route> {
  const trail = () => {
    if (!audit) throw new HttpError(404, "not_found");
    return audit;
  };
  return {
    // Only to look and to copy: the page has no way to change or delete the audit history.
    "api/audit": { method: "GET", run: (q) => trail().page(parse(auditQuery, q)) },
    "api/audit/csv": { method: "GET", file: "auditoria-ledgerharbour.csv", run: (q) => trail().csv(parse(auditRange, q)) },
    "api/status": { method: "GET", run: (q) => (parse(nothing, q), status()) },
    "api/pause": {
      method: "POST",
      run: async (body) => {
        await pause(parse(pauseBody, body).paused);
        return status();
      },
    },
    "api/history": {
      method: "GET",
      run: (q) => {
        const { text, ...rest } = parse(listQuery, q);
        const query: HistoryQuery = text ? { ...rest, text } : rest;
        return history.list(query);
      },
    },
    "api/history/item": {
      method: "GET",
      run: async (q) => {
        const record = await history.get(parse(idOnly, q).id);
        if (!record) throw new HttpError(404, "not_found");
        return record;
      },
    },
    "api/history/remove": {
      method: "POST",
      run: async (body) => {
        if (!(await history.remove(parse(idOnly, body).id))) throw new HttpError(404, "not_found");
        return { ok: true };
      },
    },
    "api/history/clear": {
      method: "POST",
      run: async (body) => {
        parse(clearBody, body);
        return { removed: await history.clear() };
      },
    },
    "api/models": { method: "GET", run: (q) => (parse(nothing, q), models.view()) },
    "api/models/choose": {
      method: "POST",
      run: async (body) => {
        const { kind, modelId } = parse(chooseBody, body);
        const error = await models.choose(kind, modelId);
        if (error) throw new HttpError(error === "unknown_model" ? 404 : 409, error);
        return { ok: true };
      },
    },
    "api/models/rescan": {
      method: "POST",
      run: async (body) => {
        parse(nothing, body);
        await models.rescan();
        return { ok: true };
      },
    },
  };
}

/**
 * Serves the page on 127.0.0.1, on a free port. Rejects when it cannot start:
 * the reader works without it, so the caller only has to note the failure.
 */
export async function startPanel({ backend, dataDir, log, now = Date.now }: PanelOptions): Promise<Panel> {
  const file = join(dataDir, PANEL_FILE);
  // Left by a reader that did not end well: its address no longer means anything.
  await fsp.rm(file, { force: true });

  let secret = randomBytes(32).toString("base64url");
  let used: { secret: string; until: number } | null = null;
  let changing: Promise<void> | null = null;
  const session = randomBytes(32).toString("base64url");
  // Cookies are shared by every port of 127.0.0.1. With an unguessable path the
  // browser never sends this one to another local server; it is not a credential.
  const base = "/" + randomBytes(12).toString("base64url") + "/";
  const table = new Map(Object.entries(routes(backend)));
  let origin = "";
  let host = "";
  let cookieName = "";

  function send(response: ServerResponse, status: number, type: string, body: string, headers: Record<string, string> = {}) {
    response.writeHead(status, {
      "Content-Type": type + "; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      ...headers,
    });
    response.end(body);
  }
  const json = (response: ServerResponse, status: number, value: unknown, headers?: Record<string, string>) =>
    send(response, status, "application/json", JSON.stringify(value), headers);
  // The rest of an unread body is dropped with the connection.
  const forbid = (response: ServerResponse) => send(response, 403, "text/plain", FORBIDDEN, { Connection: "close" });

  function hasSession(request: IncomingMessage) {
    let found = false;
    for (const part of (request.headers.cookie ?? "").split(";")) {
      const at = part.indexOf("=");
      if (at > 0 && part.slice(0, at).trim() === cookieName && same(part.slice(at + 1).trim(), session)) found = true;
    }
    return found;
  }

  async function handle(request: IncomingMessage, response: ServerResponse) {
    // A page of another site whose name now points here (DNS rebinding) sends its own name.
    const hosts = request.rawHeaders.filter((_, i, all) => i % 2 === 0 && all[i]!.toLowerCase() === "host");
    if (request.headers.host !== host || hosts.length !== 1) return forbid(response);
    const target = request.url ?? "";
    if (!target.startsWith("/") || target.startsWith("//")) return forbid(response);
    const url = new URL(target, origin);

    if (url.pathname === "/" && request.method === "GET") {
      const key = url.searchParams.get("k");
      const current = key !== null && same(key, secret);
      if (key === null || !(current || (used && now() < used.until && same(key, used.secret)))) return forbid(response);
      if (current) await changeKey();
      return send(response, 303, "text/plain", "", {
        Location: base,
        "Set-Cookie": `${cookieName}=${session}; Path=${base}; HttpOnly; SameSite=Strict`,
      });
    }

    if (!url.pathname.startsWith(base) || !hasSession(request)) return forbid(response);
    const from = request.headers.origin;
    if (from !== undefined && from !== origin) return forbid(response);
    const site = request.headers["sec-fetch-site"];
    if (site !== undefined && site !== "same-origin" && site !== "none") return forbid(response);

    const path = url.pathname.slice(base.length);
    if (path === "") {
      if (request.method !== "GET") throw new HttpError(405, "method");
      return send(response, 200, "text/html", PAGE_HTML, { "Content-Security-Policy": PAGE_CSP });
    }
    const route = table.get(path);
    if (!route) throw new HttpError(404, "not_found");
    if (request.method !== route.method) throw new HttpError(405, "method");
    if (route.method === "GET") {
      const answer = await route.run(queryObject(url.searchParams));
      return route.file
        ? send(response, 200, "text/csv", String(answer), { "Content-Disposition": `attachment; filename="${route.file}"` })
        : json(response, 200, answer);
    }

    if (from !== origin) return forbid(response);
    if (!/^application\/json(; ?charset=utf-8)?$/i.test(request.headers["content-type"] ?? ""))
      throw new HttpError(415, "media_type");
    json(response, 200, await route.run(await readJson(request)));
  }

  const server = createServer(
    { maxHeaderSize: 8192, headersTimeout: 5_000, requestTimeout: 10_000, keepAliveTimeout: 5_000, connectionsCheckingInterval: 2_000 },
    (request, response) => {
      handle(request, response).catch((error: unknown) => {
        if (response.headersSent || response.destroyed) return void response.destroy();
        // The history is there but this Windows user cannot open it: the page says so.
        const locked = error instanceof Error && error.name === "HistoryKeyError";
        const known = error instanceof HttpError ? error : locked ? new HttpError(409, "history_key") : null;
        // Only the fact: a message could quote a document.
        if (!known) log.warn("panel_request_failed");
        json(response, known?.status ?? 500, { error: known?.code ?? "internal" }, { Connection: "close" });
      });
    },
  );
  server.maxConnections = 64;
  server.on("clientError", (_error, socket) => socket.destroy());

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port: 0, exclusive: true }, () => {
      server.off("error", reject);
      resolve();
    });
  });
  server.on("error", () => log.warn("panel_failed"));
  // The page never keeps the reader's process alive.
  server.unref();

  const { port } = server.address() as AddressInfo;
  host = "127.0.0.1:" + port;
  origin = "http://" + host;
  cookieName = "lh_panel_" + port;
  const urlOf = (key: string) => `${origin}/?k=${key}`;
  const bodyOf = (key: string) => JSON.stringify({ schema: "lh-reader-panel/1", pid: process.pid, url: urlOf(key) }) + "\n";
  const temp = file + "." + process.pid + ".tmp";
  async function write(key: string) {
    try {
      await writeAtomic(nodeEgressFs, temp, file, bodyOf(key));
    } catch (error) {
      await fsp.rm(temp, { force: true }).catch(() => {});
      throw error;
    }
  }
  /** The next opening needs another key, already written for the tray. If it cannot be written, this one stays. */
  function changeKey() {
    if (closing) return;
    changing ??= anotherKey().finally(() => {
      changing = null;
    });
    return changing;
  }
  async function anotherKey() {
    const next = randomBytes(32).toString("base64url");
    try {
      // Only our own file: a later reader may have written its address already.
      if ((await fsp.readFile(file, "utf8")) !== bodyOf(secret)) return;
      await write(next);
      used = { secret, until: now() + USED_KEY_MS };
      secret = next;
    } catch {
      log.warn("panel_key_not_changed");
    }
  }

  const stop = () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  try {
    await fsp.mkdir(dataDir, { recursive: true, mode: 0o700 });
    await write(secret);
  } catch (error) {
    await stop();
    throw error;
  }

  let closing: Promise<void> | undefined;
  return {
    get url() {
      return urlOf(secret);
    },
    close: () =>
      (closing ??= (async () => {
        await changing;
        // Only our own file: a later reader may have written its address already.
        if ((await fsp.readFile(file, "utf8").catch(() => "")) === bodyOf(secret))
          await fsp.rm(file, { force: true }).catch(() => log.warn("panel_file_left"));
        await stop();
      })()),
  };
}
