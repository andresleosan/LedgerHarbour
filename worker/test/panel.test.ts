import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Script } from "node:vm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PAGE_HTML, PAGE_SCRIPT } from "../src/panel/page.ts";
import { HistoryKeyError } from "../src/panel/history.ts";
import { PANEL_FILE, startPanel, type Panel } from "../src/panel/server.ts";
import type { HistoryDetail, HistoryEntry, PanelBackend } from "../src/panel/types.ts";

const HOSTILE = `<img src=x onerror="document.title='HACKED'"></script><script>document.title='HACKED'</script>`;
const record: HistoryDetail = {
  id: "r1", jobId: "j1", kind: "invoice_read", attempt: 1,
  startedAt: "2026-12-20T10:00:00.000Z", finishedAt: "2026-12-20T10:00:09.000Z", ms: 9000,
  result: "ok", failure: null, model: "Modelo",
  summary: { title: HOSTILE, amount: "£1.00", rows: 1, pages: null, warnings: 0 },
  output: {
    fields: { supplier: HOSTILE, invoiceNumber: HOSTILE, invoiceDate: null, dueDate: null, subtotal: null, taxAmount: null, total: "£1.00", currencyReference: null },
    supplierGstNumber: null, lines: [{ description: HOSTILE, quantity: 1, net: "1.00", gst: null }], textLayer: true,
    warnings: [{ field: "lines[0].net", code: "not_in_document" }],
    paper: { kind: "credit_note", payment: "unpaid" }, independentReading: false,
  },
  input: null,
};

function fakeBackend() {
  const entry = Object.fromEntries(Object.entries(record).filter(([key]) => key !== "output" && key !== "input")) as unknown as HistoryEntry;
  return {
    status: vi.fn<PanelBackend["status"]>(() => ({
      paused: false, engine: { state: "ready", reason: null }, app: { lastContactAt: null, ok: true }, jobs: [],
    })),
    pause: vi.fn<PanelBackend["pause"]>(async () => {}),
    history: {
      list: vi.fn<PanelBackend["history"]["list"]>(async () => ({ entries: [entry], next: null, total: 1, today: { total: 4, problems: 1 } })),
      get: vi.fn(async (id: string) => (id === "r1" ? record : null)),
      remove: vi.fn(async (id: string) => id === "r1"),
      clear: vi.fn(async () => 3),
    },
    models: {
      view: vi.fn<PanelBackend["models"]["view"]>(async () => ({ models: [], choices: [], loadedId: null })),
      choose: vi.fn<PanelBackend["models"]["choose"]>(async () => null),
      rescan: vi.fn(async () => {}),
    },
    audit: {
      page: vi.fn<NonNullable<PanelBackend["audit"]>["page"]>(async () => ({
        items: [{ seq: 1, at: "2026-12-20T10:00:00.000Z", type: "job", title: "Factura o recibo", summary: HOSTILE, lines: [HOSTILE], reader: "Lector", hash: "0".repeat(64) }],
        total: 1, next: null, state: { ok: true, title: "Completo, sin cambios", problems: [], notes: [], waiting: 0 },
      })),
      csv: vi.fn(async () => "numero;fecha\r\n"),
    },
  };
}

let dataDir: string;
let backend: ReturnType<typeof fakeBackend>;
let panel: Panel;
let port: number;
let origin: string;
let logged: unknown[][];
let clock: number;
const log = { info: (...a: unknown[]) => void logged.push(a), warn: (...a: unknown[]) => void logged.push(a) };

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), "lh-panel-"));
  backend = fakeBackend();
  logged = [];
  clock = 0;
  panel = await startPanel({ backend, dataDir, log, now: () => clock });
  origin = new URL(panel.url).origin;
  port = Number(new URL(panel.url).port);
});
afterEach(async () => {
  await panel.close();
  await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

interface Answer { status: number; headers: IncomingHttpHeaders; text: string }
/** fetch() does not let a test choose Host or Origin. */
function send(path: string, headers: Record<string, string> = {}, method = "GET", body?: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const request = httpRequest({ host: "127.0.0.1", port, path, method, headers, agent: false }, (response) => {
      let text = "";
      response.setEncoding("utf8").on("data", (part: string) => (text += part)).on("end", () => resolve({ status: response.statusCode!, headers: response.headers, text }));
    });
    request.on("error", reject);
    request.end(body);
  });
}
async function enter() {
  const answer = await send(panel.url.slice(origin.length));
  return { base: answer.headers.location!, cookie: answer.headers["set-cookie"]![0]!.split(";")[0]!, answer };
}
async function client() {
  const { base, cookie } = await enter();
  return {
    base, cookie,
    get: (path: string, headers: Record<string, string> = {}) => send(base + path, { Cookie: cookie, ...headers }),
    post: (path: string, body: unknown, headers: Record<string, string> = {}) =>
      send(base + path, { Cookie: cookie, Origin: origin, "Content-Type": "application/json", ...headers }, "POST", typeof body === "string" ? body : JSON.stringify(body)),
  };
}

it("exchanges the opening address for a cookie and a clean address", async () => {
  expect(panel.url).toMatch(/^http:\/\/127\.0\.0\.1:\d{2,5}\/\?k=[A-Za-z0-9_-]{43}$/);
  const { base, cookie, answer } = await enter();
  const key = new URL(panel.url).searchParams.get("k")!;
  expect(answer.status).toBe(303);
  const set = answer.headers["set-cookie"]![0]!;
  expect(set).toMatch(new RegExp(`^lh_panel_${port}=[A-Za-z0-9_-]{43}; Path=${base}; HttpOnly; SameSite=Strict$`));
  // The address that stays in the browser's history opens nothing by itself.
  expect(base).not.toContain(key);
  expect(cookie).not.toContain(key);
  expect((await send(base, { Cookie: cookie })).status).toBe(200);
});

it("the address that opened the page, left in the browser's history, is worth nothing a minute later", async () => {
  const first = panel.url;
  expect((await send(first.slice(origin.length))).status).toBe(303);
  // The tray already has another one, and the browser may ask twice for the first.
  const saved = JSON.parse(await readFile(join(dataDir, PANEL_FILE), "utf8"));
  expect(saved.url).toBe(panel.url);
  expect(saved.url).not.toBe(first);
  expect((await send(first.slice(origin.length))).status).toBe(303);
  expect(panel.url).toBe(saved.url);
  clock += 60_001;
  expect((await send(first.slice(origin.length))).status).toBe(403);
  // Two at once change it once, and the session already open goes on.
  const { base, cookie } = await enter();
  const answers = await Promise.all([1, 2].map(() => send(panel.url.slice(origin.length))));
  expect(answers.map(({ status }) => status)).toEqual([303, 303]);
  expect((await send(base, { Cookie: cookie })).status).toBe(200);
  expect(await readdir(dataDir)).toEqual([PANEL_FILE]);
});

/** Bytes as they are, for what no client would send. */
const raw = (bytes: string) =>
  new Promise<string>((resolve) => {
    const socket = connect(port, "127.0.0.1", () => socket.end(bytes));
    let text = "";
    socket.on("data", (part) => (text += String(part)));
    socket.on("error", () => resolve(text));
    socket.on("close", () => resolve(text));
  });
it("gives nothing to odd requests", async () => {
  const { base, cookie } = await enter();
  const own = `Host: 127.0.0.1:${port}\r\nCookie: ${cookie}\r\n`;
  const post = `Origin: ${origin}\r\nContent-Type: application/json\r\n`;
  for (const [name, request] of Object.entries({
    "address of another site": `GET http://evil.example${base}api/history HTTP/1.1\r\n${own}\r\n`,
    "two hosts": `GET ${base}api/history HTTP/1.1\r\nHost: evil.example\r\n${own}\r\n`,
    "no host": `GET ${base}api/history HTTP/1.0\r\nCookie: ${cookie}\r\n\r\n`,
    "double slash": `GET /${base}api/history HTTP/1.1\r\n${own}\r\n`,
    "folders": `GET ${base}../../../../Windows/win.ini HTTP/1.1\r\n${own}\r\n`,
    "folders in disguise": `GET ${base}..%2f..%5c..%2fconfig.json HTTP/1.1\r\n${own}\r\n`,
    "a route of the language": `GET ${base}__proto__ HTTP/1.1\r\n${own}\r\n`,
    "another method": `TRACE ${base} HTTP/1.1\r\n${own}\r\n`,
    "two lengths": `POST ${base}api/history/clear HTTP/1.1\r\n${own}${post}Content-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`,
    "a body that says it is huge": `POST ${base}api/history/clear HTTP/1.1\r\n${own}${post}Content-Length: 99999999999\r\n\r\n{`,
    "a line without end": `GET ${base}${"a".repeat(20_000)} HTTP/1.1\r\n${own}\r\n`,
    "a line break in a header": `GET ${base}api/history?text=%0d%0aSet-Cookie:%20a=b${"x".repeat(200)} HTTP/1.1\r\n${own}\r\n`,
  })) {
    const answer = await raw(request);
    expect(answer, name).not.toMatch(/^HTTP\/1\.1 [23]/);
    expect(answer, name).not.toMatch(/HACKED|\[fonts\]|Set-Cookie/i);
  }
  expect(backend.history.list).not.toHaveBeenCalled();
  expect(backend.history.clear).not.toHaveBeenCalled();
  expect((await send(base, { Cookie: cookie })).status).toBe(200);
});

it("answers 403 to everything without the session", async () => {
  const { base, cookie } = await enter();
  const wrong = cookie.slice(0, -1) + (cookie.endsWith("A") ? "B" : "A");
  for (const [path, headers] of [
    ["/", {}], ["/?k=", {}], ["/?k=" + "A".repeat(43), {}], ["/favicon.ico", {}],
    [base, {}], [base + "api/status", {}], [base + "api/history", { Cookie: wrong }], [base + "nada", {}],
    ["/otra/api/status", { Cookie: cookie }], [base + "api/status", { Cookie: cookie.replace(String(port), "1") }],
  ] as [string, Record<string, string>][])
    expect((await send(path, headers)).status, path).toBe(403);
  expect((await send(base + "api/history/clear", { Origin: origin, "Content-Type": "application/json" }, "POST", '{"confirm":true}')).status).toBe(403);
  expect(backend.history.list).not.toHaveBeenCalled();
  expect(backend.history.clear).not.toHaveBeenCalled();
});

it("refuses another Host, even with the secret or the cookie", async () => {
  const { base, cookie } = await enter();
  for (const host of ["evil.example", `evil.example:${port}`, `localhost:${port}`, "127.0.0.1", `127.0.0.1:${port + 1}`]) {
    expect((await send(panel.url.slice(origin.length), { Host: host })).status, host).toBe(403);
    expect((await send(base + "api/status", { Host: host, Cookie: cookie })).status, host).toBe(403);
  }
});

it("refuses requests that start in another page", async () => {
  const c = await client();
  for (const from of ["http://127.0.0.1:3000", "https://evil.example", "null"]) {
    expect((await c.get("api/history", { Origin: from })).status).toBe(403);
    expect((await c.post("api/history/clear", { confirm: true }, { Origin: from })).status).toBe(403);
  }
  for (const site of ["same-site", "cross-site"]) expect((await c.get("api/history", { "Sec-Fetch-Site": site })).status).toBe(403);
  expect((await c.get("api/history", { "Sec-Fetch-Site": "same-origin" })).status).toBe(200);
  // A write must say where it comes from.
  expect((await send(c.base + "api/history/clear", { Cookie: c.cookie, "Content-Type": "application/json" }, "POST", '{"confirm":true}')).status).toBe(403);
  expect(backend.history.clear).not.toHaveBeenCalled();
});

it("only takes small JSON bodies", async () => {
  const c = await client();
  for (const type of ["text/plain", "application/x-www-form-urlencoded", "application/jsonp", ""])
    expect((await c.post("api/history/clear", { confirm: true }, { "Content-Type": type })).status, type).toBe(415);
  expect((await c.post("api/history/clear", "{")).status).toBe(400);
  expect((await c.post("api/history/remove", { id: "x".repeat(5000) })).status).toBe(413);
  expect((await c.post("api/history/remove", " ".repeat(5000), { "Transfer-Encoding": "chunked" })).status).toBe(413);
  expect(backend.history.clear).not.toHaveBeenCalled();
});

it("sends protective headers with every answer", async () => {
  const c = await client();
  for (const answer of [await c.get(""), await c.get("api/history"), await c.get("api/nada"), await send("/")]) {
    expect(answer.headers).toMatchObject({
      "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
      "x-frame-options": "DENY", "cross-origin-opener-policy": "same-origin", "cross-origin-resource-policy": "same-origin",
    });
    const csp = answer.headers["content-security-policy"]!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toMatch(/unsafe|https?:|\*/);
    expect(answer.headers["access-control-allow-origin"]).toBeUndefined();
    expect(answer.headers["x-powered-by"]).toBeUndefined();
  }
  expect((await c.get("")).headers["content-security-policy"]).toContain("require-trusted-types-for 'script'");
});

it("serves status, the list, a record and the models", async () => {
  const c = await client();
  expect(JSON.parse((await c.get("api/status")).text)).toEqual(backend.status());
  expect(JSON.parse((await c.get("api/history")).text)).toMatchObject({ total: 1, next: null, entries: [{ id: "r1" }] });
  expect(JSON.parse((await c.get("api/history/item?id=r1")).text)).toEqual(record);
  const missing = await c.get("api/history/item?id=nope");
  expect([missing.status, JSON.parse(missing.text)]).toEqual([404, { error: "not_found" }]);
  expect(JSON.parse((await c.get("api/models")).text)).toEqual({ models: [], choices: [], loadedId: null });
});

it("passes filters and paging on, and refuses anything else", async () => {
  const c = await client();
  await c.get("api/history?kind=invoice_read&result=failed&text=%20caf%C3%A9%20&before=r9&limit=200");
  expect(backend.history.list).toHaveBeenLastCalledWith({ kind: "invoice_read", result: "failed", text: "café", before: "r9", limit: 200 });
  await c.get("api/history?result=problems");
  expect(backend.history.list).toHaveBeenLastCalledWith({ result: "problems" });
  await c.get("api/history?text=%20");
  expect(backend.history.list).toHaveBeenLastCalledWith({});
  backend.history.list.mockClear();
  for (const query of ["kind=other", "result=x", "limit=0", "limit=201", "limit=1e2", "limit=-1", "limit=", "before=", "text=" + "a".repeat(201), "extra=1", "limit=1&limit=2"])
    expect((await c.get("api/history?" + query)).status, query).toBe(400);
  expect(backend.history.list).not.toHaveBeenCalled();
  expect((await c.get("api/history/item")).status).toBe(400);
  expect((await c.get("api/status?x=1")).status).toBe(400);
});

it("pauses and resumes, only from its own page", async () => {
  const c = await client();
  backend.status.mockReturnValue({ ...backend.status(), paused: true });
  expect(JSON.parse((await c.post("api/pause", { paused: true })).text)).toMatchObject({ paused: true });
  expect((await c.post("api/pause", { paused: false })).status).toBe(200);
  expect(backend.pause.mock.calls).toEqual([[true], [false]]);
  backend.pause.mockClear();
  const json = { "Content-Type": "application/json" };
  const own = { ...json, Cookie: c.cookie, Origin: origin };
  const body = '{"paused":true}';
  for (const [name, headers, status] of [
    ["no session", { ...json, Origin: origin }, 403],
    ["no origin", { ...json, Cookie: c.cookie }, 403],
    ["another origin", { ...own, Origin: "http://127.0.0.1:3000" }, 403],
    ["another host", { ...own, Host: "evil.example" }, 403],
    ["another site", { ...own, "Sec-Fetch-Site": "cross-site" }, 403],
    ["a form", { ...own, "Content-Type": "text/plain" }, 415],
  ] as [string, Record<string, string>, number][])
    expect((await send(c.base + "api/pause", headers, "POST", body)).status, name).toBe(status);
  for (const wrong of [{}, { paused: "true" }, { paused: true, all: 1 }]) expect((await c.post("api/pause", wrong)).status).toBe(400);
  expect((await c.get("api/pause")).status).toBe(405);
  expect(backend.pause).not.toHaveBeenCalled();
});

it("deletes one or all", async () => {
  const c = await client();
  expect((await c.post("api/history/remove", { id: "r1" })).status).toBe(200);
  expect((await c.post("api/history/remove", { id: "nope" })).status).toBe(404);
  expect((await c.post("api/history/remove", { id: "r1", all: true })).status).toBe(400);
  for (const body of [{}, { confirm: false }, []]) expect((await c.post("api/history/clear", body)).status).toBe(400);
  expect(backend.history.clear).not.toHaveBeenCalled();
  expect(JSON.parse((await c.post("api/history/clear", { confirm: true })).text)).toEqual({ removed: 3 });
  expect((await c.get("api/history/clear")).status).toBe(405);
  expect((await c.post("api/history", {})).status).toBe(405);
});

it("chooses a model and says why it cannot", async () => {
  const c = await client();
  expect((await c.post("api/models/choose", { kind: "invoice_read", modelId: "m1" })).status).toBe(200);
  expect(backend.models.choose).toHaveBeenLastCalledWith("invoice_read", "m1");
  for (const [code, status] of [["unknown_model", 404], ["needs_images", 409], ["not_managed", 409]] as const) {
    backend.models.choose.mockResolvedValueOnce(code);
    const answer = await c.post("api/models/choose", { kind: "invoice_read", modelId: "m1" });
    expect([answer.status, JSON.parse(answer.text)]).toEqual([status, { error: code }]);
  }
  expect((await c.post("api/models/choose", { kind: "other", modelId: "m1" })).status).toBe(400);
  expect((await c.post("api/models/rescan", {})).status).toBe(200);
  expect(backend.models.rescan).toHaveBeenCalledOnce();
});

it("tells nothing about an internal error, to the page or the log", async () => {
  const c = await client();
  backend.history.get.mockRejectedValueOnce(new Error("C:\\secreto Bramble £1,302.00"));
  backend.status.mockImplementationOnce(() => { throw new Error("secreto"); });
  for (const path of ["api/history/item?id=r1", "api/status"]) {
    const answer = await c.get(path);
    expect([answer.status, JSON.parse(answer.text)]).toEqual([500, { error: "internal" }]);
  }
  expect(logged).toEqual([["panel_request_failed"], ["panel_request_failed"]]);
});

it("writes panel.json while it serves and removes it on close", async () => {
  const file = join(dataDir, PANEL_FILE);
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ schema: "lh-reader-panel/1", pid: process.pid, url: panel.url });
  expect(await readdir(dataDir)).toEqual([PANEL_FILE]);
  await Promise.all([panel.close(), panel.close()]);
  expect(existsSync(file)).toBe(false);
  await expect(send("/")).rejects.toThrow();
  expect(JSON.stringify(logged)).not.toContain("127.0.0.1");
});

it("leaves the panel.json of a later reader alone, and gives each start its own secret", async () => {
  const later = await startPanel({ backend, dataDir, log });
  expect(new URL(later.url).searchParams.get("k")).not.toBe(new URL(panel.url).searchParams.get("k"));
  await panel.close();
  expect(JSON.parse(await readFile(join(dataDir, PANEL_FILE), "utf8")).url).toBe(later.url);
  await later.close();
});

it("shows and exports the audit history, only with the session and never to change it", async () => {
  const c = await client();
  expect(JSON.parse((await c.get("api/audit?from=2026-12-01&before=9")).text).state.title).toBe("Completo, sin cambios");
  expect(backend.audit.page).toHaveBeenCalledWith({ from: "2026-12-01", before: 9 });
  const csv = await c.get("api/audit/csv?from=2026-12-01&to=2026-12-31");
  expect(csv.headers).toMatchObject({ "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="auditoria-ledgerharbour.csv"', "cache-control": "no-store" });
  expect((await c.get("api/audit?from=2026-02-31")).status).toBe(400);
  expect((await c.post("api/audit", {})).status).toBe(405);
  expect((await c.get("api/audit/csv", { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
  expect((await send(c.base + "api/audit/csv")).status).toBe(403);
});

it("rejects when it cannot write panel.json", async () => {
  const blocked = join(dataDir, "archivo");
  await writeFile(blocked, "");
  await expect(startPanel({ backend, dataDir: blocked, log })).rejects.toThrow();
});

it("the page holds no data and never turns text into markup", async () => {
  const c = await client();
  expect((await c.get("")).text).toBe(PAGE_HTML);
  expect(() => new Script(PAGE_SCRIPT)).not.toThrow();
  expect(PAGE_SCRIPT).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment|srcdoc|\beval\b|new Function|\b(alert|confirm|prompt)\(/);
  expect(PAGE_SCRIPT).not.toContain("</script");
  const answer = await c.get("api/history/item?id=r1");
  expect(answer.headers["content-type"]).toBe("application/json; charset=utf-8");
});

// A real browser, when there is one: its own temporary profile, never the person's.
const browser = [
  process.env["ProgramFiles"] + "\\Google\\Chrome\\Application\\chrome.exe",
  process.env["ProgramFiles(x86)"] + "\\Microsoft\\Edge\\Application\\msedge.exe",
].find((path) => existsSync(path));
/** The page as a real browser leaves it, with a profile of its own. */
async function rendered(route: string) {
  const profile = await mkdtemp(join(tmpdir(), "lh-panel-browser-"));
  try {
    const { stdout } = await promisify(execFile)(
      browser!,
      ["--headless=new", "--disable-gpu", "--no-first-run", "--disable-extensions", "--user-data-dir=" + profile, "--virtual-time-budget=4000", "--dump-dom", panel.url + route],
      { timeout: 45_000, maxBuffer: 10_000_000, windowsHide: true },
    );
    return stdout;
  } finally {
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
}
it.skipIf(!browser)("shows document text with HTML and scripts as plain text in a browser", { timeout: 60_000 }, async () => {
  const html = await rendered("#/historial/r1");
  expect(backend.history.get).toHaveBeenCalledWith("r1");
  expect(html).toContain("&lt;img src=x onerror=");
  expect(html).toContain("No aparece así en el documento");
  for (const shown of ["Nota de abono", "Sin pagar", "No pudo confirmar todos los datos"]) expect(html).toContain(shown);
  expect(html).not.toMatch(/<img|<title>HACKED/);
});
it.skipIf(!browser)("tells that a model's file is another one, as plain text", { timeout: 60_000 }, async () => {
  backend.status.mockReturnValue({ ...backend.status(), models: [{ name: HOSTILE, state: "changed", at: "2026-12-20T10:00:00.000Z" }, { name: "Probado", state: "tested", at: null }] });
  const html = await rendered("#/historial");
  expect(html).toMatch(/<div id="model-notice"(?![^>]*hidden)/);
  expect(html).toContain("ha cambiado. El lector lo prueba solo antes de usarlo.");
  expect(html).not.toContain("Probado");
  expect(html).not.toMatch(/<img|<title>HACKED/);
});
it.skipIf(!browser)("says first what the reader does now and what to do about it", { timeout: 120_000 }, async () => {
  const title = (html: string) => /<h1 id="history-title"[^>]*>([^<]*)/.exec(html)?.[1];
  const status = backend.status();
  const job = { kind: "statement_read" as const, page: 3, pages: 7, since: new Date(Date.now() - 72_000).toISOString() };
  for (const [now, said, more] of [
    [{ jobs: [job] }, "Leyendo un extracto", "Página 3 de 7 · lleva 1 min"],
    [{ paused: true, engine: { state: "stopped", reason: null } }, "En pausa", "La tarjeta gráfica está libre."],
    [{ engine: { state: "stopped", reason: "vram" } }, "Esperando a la tarjeta gráfica", "Cierra juegos"],
    [{ engine: { state: "ready", reason: "documents_denied" } }, "Windows no deja abrir documentos", "Abre el antivirus y permite el lector"],
    [{ app: { lastContactAt: null, ok: false, failure: "network" } }, "Sin conexión con LedgerHarbour", "tiene internet"],
  ] as [Partial<typeof status>, string, string][]) {
    backend.status.mockReturnValue({ ...status, ...now });
    const html = await rendered("#/historial");
    expect(title(html)).toBe(said);
    expect(html).toContain(more);
    expect(html).toContain("Hoy: 4 terminados, 1 con problemas.");
  }
});
it.skipIf(!browser)("shows the audit history as plain text in a browser", { timeout: 60_000 }, async () => {
  const html = await rendered("#/auditoria");
  expect(html).toContain("Completo, sin cambios.");
  expect(html).toContain("&lt;img src=x onerror=");
  expect(html).not.toMatch(/<img|<title>HACKED/);
});
it.skipIf(!browser)("says that the history's key cannot be opened", { timeout: 60_000 }, async () => {
  vi.mocked(backend.history.list).mockRejectedValue(new HistoryKeyError("unusable"));
  expect(await rendered("#/historial")).toMatch(/<div id="list-error"(?![^>]*hidden)[^>]*><div id="list-problem">No se puede abrir la clave del historial/);
});

it.skipIf(process.platform !== "win32")("the tray script parses in Windows PowerShell and keeps its encoding", { timeout: 30_000 }, async () => {
  const script = join(import.meta.dirname, "..", "scripts", "windows", "bandeja.ps1");
  const bytes = await readFile(script);
  expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const command =
    "$e = $null; $t = $null; $ast = [System.Management.Automation.Language.Parser]::ParseFile($env:LH_SCRIPT, [ref]$t, [ref]$e); " +
    "$f = $ast.Find({ param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-UrlPanel' }, $true); " +
    // Only this function runs, with this test's own panel.json in place of the reader's.
    "Set-StrictMode -Version Latest; Invoke-Expression $f.Extent.Text; $S = @{ Lector = [pscustomobject]@{ HasExited = $false } }; $PanelFile = $env:LH_PANEL; " +
    "$good = (Get-UrlPanel) -ceq $env:LH_URL; $S.Lector.HasExited = $true; $stopped = $null -eq (Get-UrlPanel); $S.Lector.HasExited = $false; " +
    "$bad = @('http://127.0.0.1:80@evil.example/', 'http://127.0.0.1.evil.example:80/', 'https://evil.example/', 'file:///C:/x.exe', ($env:LH_URL + '&x=1')) | " +
    "Where-Object { [System.IO.File]::WriteAllText($env:LH_BAD, (@{ pid = $PID; url = $_ } | ConvertTo-Json)); $PanelFile = $env:LH_BAD; Get-UrlPanel }; " +
    "$PanelFile = 'X:\\nada'; $missing = $null -eq (Get-UrlPanel); " +
    "Write-Output ('errores={0} buena={1} parado={2} malas={3} falta={4}' -f $e.Count, $good, $stopped, @($bad).Count, $missing)";
  const { stdout } = await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
    windowsHide: true,
    env: { ...process.env, LH_SCRIPT: script, LH_PANEL: join(dataDir, PANEL_FILE), LH_URL: panel.url, LH_BAD: join(dataDir, "bad.json") },
  });
  expect(stdout.trim()).toBe("errores=0 buena=True parado=True malas=0 falta=True");
});
