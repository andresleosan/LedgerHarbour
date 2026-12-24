// The reader as it is installed: one bundled file, started as a program of its own, against a pretend app and a
// pretend engine on 127.0.0.1. Every document is invented.
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "esbuild";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import type { InvoiceReading } from "../src/contract.ts";
import { CHILD_ARGUMENT } from "../src/documents/wire.ts";
import { pauseCommand } from "../src/commands.ts";
import { processAlive, readStatus, requestStop } from "../src/state.ts";
import { startFakeApp, type FakeApp } from "./support/fake-app.ts";
import { endlessPdf, rawPdf } from "./support/pdfs.ts";
import { childrenOf } from "./support/processes.ts";

const PROGRAM = resolve("dist", "prueba-lector.mjs");
const MARK = "ZARZAMORA";
const invoicePdf = () =>
  rawPdf(
    "BT /F 12 Tf 14 TL 40 780 Td " +
      [`${MARK} TOOLS LTD   Invoice No: INV-T-0042`, "Invoice date: 12/11/2026", "Widget   2   100.00", "Subtotal   100.00", "Total   100.00 GBP"].map((row) => `(${row}) Tj T*`).join(" ") +
      " ET",
  );
const reading = {
  fields: { supplier: `${MARK} TOOLS LTD`, invoiceNumber: "INV-T-0042", invoiceDate: "12/11/2026", dueDate: null, subtotal: "100.00", taxAmount: null, total: "100.00", currencyReference: "GBP" },
  supplierGstNumber: null,
  lines: [{ description: "Widget", quantity: 2, net: "100.00", gst: null }],
};

let root: string;
let app: FakeApp;
let engine: Server;
let asked: number;
let reader: ChildProcess | null;
let screen: string;

beforeAll(async () => {
  await build({ entryPoints: ["src/cli.ts"], platform: "node", format: "esm", bundle: true, packages: "external", outfile: PROGRAM, logLevel: "error" });
});
afterAll(() => rm(PROGRAM, { force: true }));
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lh-package-"));
  app = await startFakeApp();
  asked = 0;
  screen = "";
  engine = createServer((request, response) => {
    request.resume().on("end", () => {
      if (request.method === "POST") asked++;
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(reading) } }] }));
    });
  });
  await new Promise<void>((done) => engine.listen(0, "127.0.0.1", done));
});
afterEach(async () => {
  reader?.kill("SIGKILL");
  await app.close();
  engine.closeAllConnections();
  await new Promise((done) => engine.close(done));
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const dataDir = () => join(root, "datos");
async function start() {
  const example = JSON.parse(await readFile("config.example.json", "utf8"));
  const url = `http://127.0.0.1:${(engine.address() as AddressInfo).port}`;
  await writeFile(join(root, "reader.token"), app.token);
  await writeFile(
    join(root, "config.json"),
    JSON.stringify({
      ...example,
      serverUrl: app.url,
      workerId: app.workerId,
      dataDir: "datos",
      roles: { reader: { ...example.roles.reader, baseUrl: url + "/v1" } },
      runtime: { ...example.runtime, manage: false, healthUrl: url + "/health" },
    }),
  );
  // Its folders are all ours: nothing of the person who runs the tests is touched, and what it leaves can be seen.
  const child = spawn(process.execPath, [PROGRAM, "run", join(root, "config.json")], {
    cwd: root,
    env: { ...process.env, TMP: root, TEMP: root, TMPDIR: root, LOCALAPPDATA: join(root, "local"), USERPROFILE: root, HOME: root },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (text) => (screen += String(text)));
  reader = child;
  return child;
}
async function until(done: () => boolean | Promise<boolean>, ms = 15_000) {
  for (const end = Date.now() + ms; !(await done()); await new Promise((r) => setTimeout(r, 50))) if (Date.now() > end) throw new Error("too late: " + screen.slice(-2000));
}
/** Every file under the reader's folders that says the mark. */
async function marked() {
  const found: string[] = [];
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true }))
    if (entry.isFile() && (await readFile(join(entry.parentPath, entry.name)).catch(() => Buffer.alloc(0))).includes(MARK)) found.push(entry.name);
  return found;
}
const documents = (pid: number) => childrenOf(pid, CHILD_ARGUMENT);

it("reads past hostile files, bad downloads and a pause, and ends clean", async () => {
  const child = await start();
  app.spoilInputs(["cut", "altered"]);
  const good = await app.outcome(app.enqueue({ kind: "invoice_read", file: { mimeType: "application/pdf", bytes: invoicePdf() } }));
  expect(good.ok && (good.output as InvoiceReading).fields.total).toBe("100.00");

  const started = Date.now();
  const endless = app.enqueue({ kind: "invoice_read", file: { mimeType: "application/pdf", bytes: endlessPdf() } });
  await until(async () => (await readStatus(dataDir()))?.jobs.length === 1);
  await new Promise((done) => setTimeout(done, 2_000));
  // In the middle of a page that never ends, the reader still hears a pause.
  await pauseCommand({ dataDir: dataDir() }, true, { out() {}, err() {} });
  await until(async () => (await readStatus(dataDir()))?.paused === true, 5_000);
  expect(await app.outcome(endless)).toEqual({ ok: false, failure: "unreadable" });
  expect(Date.now() - started).toBeLessThan(35_000);
  await until(() => documents(child.pid!).length === 0);

  await pauseCommand({ dataDir: dataDir() }, false, { out() {}, err() {} });
  const before = asked;
  const junk = app.enqueue({ kind: "invoice_read", file: { mimeType: "image/jpeg", bytes: new Uint8Array([255, 216, 255, 217]) } });
  expect(await app.outcome(junk)).toEqual({ ok: false, failure: "unreadable" });
  expect(asked).toBe(before);
  const last = await app.outcome(app.enqueue({ kind: "invoice_read", file: { mimeType: "application/pdf", bytes: invoicePdf() } }));
  expect(last.ok).toBe(true);
  expect(app.refused).toEqual([]);

  await requestStop(dataDir(), true);
  await until(() => child.exitCode !== null, 30_000);
  expect(child.exitCode).toBe(0);
  expect(await marked()).toEqual([]);
  expect(screen).not.toContain(MARK);
  expect(screen).not.toContain(app.token);
  expect(existsSync(join(dataDir(), "panel.json"))).toBe(false);
}, 120_000);

it("killed in the middle of a document, it leaves no process and no content behind, and starts again", async () => {
  const child = await start();
  const first = app.enqueue({ kind: "invoice_read", file: { mimeType: "application/pdf", bytes: invoicePdf() } });
  expect((await app.outcome(first)).ok).toBe(true);
  app.enqueue({ kind: "invoice_read", file: { mimeType: "application/pdf", bytes: endlessPdf() } });
  let pids: number[] = [];
  await until(() => (pids = documents(child.pid!)).length > 0);
  await new Promise((done) => setTimeout(done, 2_000));
  child.kill("SIGKILL");
  await until(() => pids.every((pid) => !processAlive(pid)), 6_000);
  expect(await marked()).toEqual([]);

  await start();
  const again = await app.outcome(app.enqueue({ kind: "invoice_read", file: { mimeType: "application/pdf", bytes: invoicePdf() } }));
  expect(again.ok).toBe(true);
}, 60_000);
