// End to end without a graphics card: a fake app on 127.0.0.1, a scripted model,
// and the real loop, client, PDF reader, pipelines and egress boundary.
// Every document, name and amount here is invented.
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import PDFDocument from "pdfkit";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createServerClient } from "../src/api-client.ts";
import { formatStatus, runReader, type Io } from "../src/commands.ts";
import { loadConfig } from "../src/config.ts";
import type { InvoiceReading, LineProposalInput, StatementReadingOutput } from "../src/contract.ts";
import { createEgressBoundary } from "../src/egress/boundary.ts";
import { respondOnce } from "../src/egress/simulated-responder.ts";
import { createLogger } from "../src/log.ts";
import { readStatus, requestStop, isStopRequestedSync } from "../src/state.ts";
import type { LlmClient, LlmRequest } from "../src/types.ts";
import type { ModelSwitch } from "../src/model/model-switch.ts";
import { createHistoryStore } from "../src/panel/history.ts";
import type { HistoryStore } from "../src/panel/types.ts";
import { filesIn } from "./support/files.ts";
import { startFakeApp, type FakeApp } from "./support/fake-app.ts";
import { singleModel } from "./support/single-model.ts";

async function textPdf(rows: string[]) {
  const doc = new PDFDocument({ autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  doc.addPage();
  rows.forEach((row, i) => doc.text(row, 50, 50 + i * 16, { lineBreak: false }));
  doc.end();
  await done;
  return { mimeType: "application/pdf" as const, bytes: new Uint8Array(Buffer.concat(chunks)) };
}

const invoicePage = [
  "INVENTED TOOLS (TEST) LTD   Invoice No: INV-T-0042",
  "Invoice date: 12/11/2026",
  "Widget   2   100.00",
  "Subtotal   100.00",
  "Total   100.00",
];
const invoice: Omit<InvoiceReading, "warnings"> = {
  fields: {
    supplier: "INVENTED TOOLS (TEST) LTD",
    invoiceNumber: "INV-T-0042",
    invoiceDate: "12/11/2026",
    dueDate: null,
    subtotal: "100.00",
    taxAmount: null,
    total: "100.00",
    currencyReference: "GBP",
  },
  supplierGstNumber: null,
  lines: [{ description: "Widget", quantity: 2, net: "100.00", gst: null }],
  textLayer: true,
};
const statementPage = [
  "INVENTED BANK (TEST)   Account 12345678",
  "Statement 01/11/2026 to 30/11/2026",
  "Opening balance 1,000.00",
  "02/11/2026   PRINTSHOP FICT MARKETING FLYERS   -120.00   880.00",
  "05/11/2026   OWNER FUNDS INTRO TEST   500.00   1,380.00",
  "Closing balance 1,380.00",
];
const statement: Omit<StatementReadingOutput, "warnings"> = {
  bankName: "INVENTED BANK (TEST)",
  accountNumber: "12345678",
  periodStart: "01/11/2026",
  periodEnd: "30/11/2026",
  openingBalance: "1,000.00",
  closingBalance: "1,380.00",
  pages: [
    {
      page: 1,
      openingBalance: "1,000.00",
      closingBalance: "1,380.00",
      lines: [
        { date: "02/11/2026", description: "PRINTSHOP FICT MARKETING FLYERS", amount: "-120.00", balance: "880.00" },
        { date: "05/11/2026", description: "OWNER FUNDS INTRO TEST", amount: "500.00", balance: "1,380.00" },
      ],
    },
  ],
};
/** What the app gets for it: dates as YYYY-MM-DD, amounts as plain decimals with a dot. */
const statementForApp: Omit<StatementReadingOutput, "warnings"> = {
  ...statement,
  periodStart: "2026-11-01",
  periodEnd: "2026-11-30",
  openingBalance: "1000.00",
  closingBalance: "1380.00",
  pages: [
    {
      page: 1,
      openingBalance: "1000.00",
      closingBalance: "1380.00",
      lines: [
        { date: "2026-11-02", description: "PRINTSHOP FICT MARKETING FLYERS", amount: "-120.00", balance: "880.00" },
        { date: "2026-11-05", description: "OWNER FUNDS INTRO TEST", amount: "500.00", balance: "1380.00" },
      ],
    },
  ],
};
const proposal = (privacy: "local" | "hybrid"): LineProposalInput => ({
  line: { date: "2026-11-02", description: "CARD 4532 PRINTSHOP FICT MARKETING FLYERS 02/11 £120.00", amountPence: -12000 },
  ownerText: "",
  options: [
    { id: "c-ads", kind: "category", label: "Advertising and marketing" },
    { id: "c-office", kind: "category", label: "Office expenses" },
    { id: "c-other", kind: "category", label: "Other expenses" },
  ],
  locale: "es",
  privacy,
  scope: "5c0be1e2a7d94f30",
});

/** Answers by what is asked: invoice, statement page or line proposal (always the catch-all). */
function scriptedModel() {
  const calls: LlmRequest<unknown>[] = [];
  const llm: LlmClient = {
    supportsImages: false,
    async completeJson<T>(request: LlmRequest<T>) {
      calls.push(request as LlmRequest<unknown>);
      const props = (request.schema.properties ?? {}) as Record<string, unknown>;
      const answer =
        "items" in props
          ? { items: [] }
          : "optionId" in props
          ? { optionId: "c-other", reason: "No está claro.", ruleText: "" }
          : "pages" in props
            ? statement
            : { ...invoice, textLayer: false };
      return request.parse.parse(structuredClone(answer));
    },
  };
  return { llm, calls };
}

let root: string;
let app: FakeApp;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lh-e2e-"));
  app = await startFakeApp();
});
afterEach(async () => {
  await app.close();
  await rm(root, { recursive: true, force: true });
});

async function start(egress: Record<string, unknown>, options: { history?: (dataDir: string) => HistoryStore; models?: ModelSwitch; documents?: () => Promise<string | null> } = {}) {
  const example = JSON.parse(await readFile("config.example.json", "utf8"));
  const file = join(root, "config.json");
  await writeFile(
    file,
    JSON.stringify({
      ...example,
      serverUrl: app.url,
      workerId: app.workerId,
      tokenFile: "reader.token",
      dataDir: "datos",
      runtime: { ...example.runtime, manage: false },
      egress: { exchangeDir: "Intercambio", stateDir: "Salida", ...egress },
    }),
  );
  const config = loadConfig(file);
  const lines: string[] = [];
  const log = createLogger((line) => lines.push(line));
  const screen: string[] = [];
  const io: Io = { out: (t) => screen.push(t), err: (t) => screen.push(t) };
  const model = scriptedModel();
  const controller = new AbortController();
  const done = runReader({
    config,
    models: options.models ?? singleModel({ llm: model.llm, config }),
    history: options.history?.(config.dataDir) ?? null,
    client: createServerClient(config, app.token),
    documents: options.documents,
    egress: createEgressBoundary(config.egress, { logger: log }),
    log,
    io,
    signal: controller.signal,
    draftsDir: null,
    statusEveryMs: 50,
    stopCheckEveryMs: 50,
  });
  return {
    config,
    lines,
    screen,
    calls: model.calls,
    done,
    async stop() {
      controller.abort();
      return done;
    },
  };
}

const invented = [
  "INVENTED",
  "Widget",
  "PRINTSHOP",
  "MARKETING",
  "FLYERS",
  "OWNER FUNDS",
  "12345678",
  "100.00",
  "120.00",
  "1,380.00",
  "880.00",
];

it("local mode: an invoice PDF, a statement and a proposal come back, and nothing is written to the exchange folder", async () => {
  const reader = await start({ mode: "local" });
  const invoiceId = app.enqueue({ kind: "invoice_read", file: await textPdf(invoicePage) });
  const statementId = app.enqueue({ kind: "statement_read", file: await textPdf(statementPage) });
  // A hybrid request is refused by the local configuration: the first key is missing.
  const proposalId = app.enqueue({ kind: "line_proposal", input: proposal("hybrid") });

  expect(await app.outcome(invoiceId)).toEqual({
    ok: true,
    // A text PDF: every value checked against its text layer and the sums tie; no image to read twice.
    output: { ...invoice, warnings: [], checks: { evidence: true, secondReader: false, sums: true }, paper: { kind: "unsure", payment: "unsure" } },
  });
  expect(await app.outcome(statementId)).toEqual({ ok: true, output: { ...statementForApp, warnings: [], textEvidence: true } });
  expect(await app.outcome(proposalId)).toEqual({
    ok: true,
    output: { optionId: "c-other", reason: "No está claro.", ruleText: "", source: "local", externalPending: false, agreement: "none" },
  });
  // The status file says where the reader stands, without any document content.
  await new Promise((done) => setTimeout(done, 120));
  const status = await readStatus(reader.config.dataDir);
  expect(status).toMatchObject({
    pid: process.pid,
    stoppedAt: null,
    engine: { state: "ready", reason: null, device: "gpu" },
    app: { ok: true },
    privacy: { mode: "local" },
    external: { awaitingApproval: 0, sent: 0 },
  });
  expect(await reader.stop()).toBe(0);

  expect(existsSync(reader.config.egress.exchangeDir)).toBe(false);
  expect(existsSync(reader.config.egress.stateDir)).toBe(false);
  expect(app.refused).toEqual([]);
  const statusText = await readFile(join(reader.config.dataDir, "estado.json"), "utf8");
  expect(JSON.parse(statusText).stoppedAt).not.toBeNull();
  // No log line or status carries a description, a name or an amount from the documents.
  for (const text of [...reader.lines, statusText])
    for (const word of invented) expect(text).not.toContain(word);
  // The lock was released: another run could start.
  expect(existsSync(join(reader.config.dataDir, "lector.lock"))).toBe(false);
});

it("while Windows does not let documents be opened, the status says so and nothing is taken", async () => {
  const reader = await start({ mode: "local" }, { documents: async () => "EPERM" });
  const id = app.enqueue({ kind: "invoice_read", file: await textPdf(invoicePage) });
  await new Promise((done) => setTimeout(done, 400));
  const status = (await readStatus(reader.config.dataDir))!;
  expect(status.engine.reason).toBe("documents_denied");
  expect(formatStatus(status, true, Date.now())).toContain("Esperando: Windows no deja abrir documentos: el antivirus");
  expect(await reader.stop()).toBe(0);
  expect(reader.lines.join()).not.toContain(id);
});

it("an app deployed before the optional fields accepts every answer of this reader", async () => {
  await app.close();
  app = await startFakeApp(undefined, undefined, true);
  const reader = await start({ mode: "local" });
  const invoiceId = app.enqueue({ kind: "invoice_read", file: await textPdf(invoicePage) });
  const proposalId = app.enqueue({ kind: "line_proposal", input: proposal("local") });
  expect(await app.outcome(invoiceId)).toEqual({ ok: true, output: { ...invoice, warnings: [] } });
  expect(await app.outcome(proposalId)).toEqual({
    ok: true,
    output: { optionId: "c-other", reason: "No está claro.", ruleText: "", source: "local", externalPending: false },
  });
  expect(app.refused).toEqual([]);
  expect(await reader.stop()).toBe(0);
});

it("hybrid mode: a line is queued without its private data, the simulated responder answers and the next ask is external", async () => {
  const reader = await start({ mode: "hybrid", approval: "auto", privateNames: ["Printshop Fict"] });
  const first = app.enqueue({ kind: "line_proposal", input: proposal("hybrid") });
  expect(await app.outcome(first)).toEqual({
    ok: true,
    output: { optionId: "c-other", reason: "No está claro.", ruleText: "", source: "local", externalPending: true, agreement: "none" },
  });
  const outbox = join(reader.config.egress.exchangeDir, "outbox");
  const sent = await readdir(outbox);
  expect(sent).toHaveLength(1);
  const packet = await readFile(join(outbox, sent[0]), "utf8");
  // The private name is a code; the shop's words, the price and the date are real.
  expect(packet).not.toMatch(/PRINTSHOP/i);
  expect(JSON.parse(packet).rows[0]).toMatchObject({ date: "2026-11-02", amount: "-120.00", direction: "out" });
  expect(JSON.parse(packet).rows[0].text).toMatch(/\[PERSONA_1\] MARKETING FLYERS 02\/11 £120\.00$/);

  expect(await respondOnce(reader.config.egress.exchangeDir)).toBe(1);
  const second = app.enqueue({ kind: "line_proposal", input: proposal("hybrid") });
  const answer = await app.outcome(second);
  // They disagree: the external option is proposed, without agreement, and a closed sentence names both.
  expect(answer).toEqual({
    ok: true,
    output: {
      optionId: "c-ads",
      reason: "Codex propone «Advertising and marketing»; el modelo local proponía «Other expenses». Elige tú.",
      ruleText: "",
      source: "external",
      externalPending: false,
      agreement: "none",
    },
  });
  expect(await reader.stop()).toBe(0);
  // The answer was taken and the query withdrawn; the ledger keeps what left.
  expect(await filesIn(outbox)).toEqual([]);
  expect(await filesIn(join(reader.config.egress.exchangeDir, "inbox"))).toEqual([]);
  const ledger = await readFile(join(reader.config.egress.stateDir, "registro-salida.jsonl"), "utf8");
  expect(ledger.trim().split("\n")).toHaveLength(1);
  for (const line of reader.lines) for (const word of invented) expect(line).not.toContain(word);
});

it("a second reader on the same data folder refuses to start", async () => {
  const reader = await start({ mode: "local" });
  await new Promise((done) => setTimeout(done, 50));
  const again = await runReader({
    config: reader.config,
    models: singleModel(),
    history: null,
    client: createServerClient(reader.config, app.token),
    egress: createEgressBoundary(reader.config.egress),
    log: createLogger(() => undefined),
    io: { out() {}, err() {} },
    signal: new AbortController().signal,
    pid: process.pid + 1,
    alive: () => true,
  });
  expect(again).toBe(1);
  expect(await reader.stop()).toBe(0);
});

it("a token the app does not know stops the reader with a clear message", async () => {
  const example = JSON.parse(await readFile("config.example.json", "utf8"));
  const file = join(root, "config.json");
  await writeFile(file, JSON.stringify({ ...example, serverUrl: app.url, workerId: app.workerId, dataDir: "datos" }));
  const config = loadConfig(file);
  const screen: string[] = [];
  const code = await runReader({
    config,
    models: singleModel({ runtime: { state: () => "stopped" } }),
    history: null,
    client: createServerClient(config, "w".repeat(43)),
    egress: createEgressBoundary(config.egress),
    log: createLogger(() => undefined),
    io: { out: (t) => screen.push(t), err: (t) => screen.push(t) },
    signal: new AbortController().signal,
    draftsDir: null,
  });
  expect(code).toBe(1);
  expect(screen.join("\n")).toMatch(/rechazó el token/);
  expect(screen.join("\n")).not.toContain("w".repeat(43));
});

it("a stop request in the data folder ends run as Ctrl+C would; a stale one is cleared at start", async () => {
  // Left over from an earlier run: it must not stop the new one.
  await requestStop(join(root, "datos"), true);
  const reader = await start({ mode: "local" });
  await new Promise((done) => setTimeout(done, 200));
  expect(isStopRequestedSync(reader.config.dataDir)).toBe(false);
  const proposalId = app.enqueue({ kind: "line_proposal", input: proposal("local") });
  expect(await app.outcome(proposalId)).toMatchObject({ ok: true });
  // What `stop` (and the tray's «Salir») does.
  await requestStop(reader.config.dataDir, true);
  expect(await reader.done).toBe(0);
  expect(reader.screen.join("\n")).toContain("Deteniendo a petición");
  expect(isStopRequestedSync(reader.config.dataDir)).toBe(false);
  expect(existsSync(join(reader.config.dataDir, "lector.lock"))).toBe(false);
  expect((await readStatus(reader.config.dataDir))?.stoppedAt).not.toBeNull();
});

it("keeps what was read in the encrypted history and shows it in the local page", async () => {
  const protector = {
    protect: async (plain: Buffer) => Buffer.from(plain.map((b) => b ^ 0x5a)),
    unprotect: async (sealed: Buffer) => Buffer.from(sealed.map((b) => b ^ 0x5a)),
  };
  const open = (dataDir: string) =>
    createHistoryStore({ dir: join(dataDir, "historial"), logFile: join(dataDir, "registro.log"), protector });
  const reader = await start({ mode: "local" }, { history: open });
  const invoiceId = app.enqueue({ kind: "invoice_read", file: await textPdf(invoicePage) });
  await app.outcome(invoiceId);
  const proposalId = app.enqueue({ kind: "line_proposal", input: { ...proposal("local"), privateNames: ["Secret Person"] } });
  await app.outcome(proposalId);

  const panelFile = join(reader.config.dataDir, "panel.json");
  const { url } = JSON.parse(await readFile(panelFile, "utf8")) as { url: string };
  const entry = await fetch(url, { redirect: "manual" });
  const page = new URL(entry.headers.get("location")!, url).href;
  const headers = { Cookie: entry.headers.get("set-cookie")!.split(";")[0]! };
  const list = async () =>
    (await (await fetch(page + "api/history", { headers })).json()) as Awaited<ReturnType<HistoryStore["list"]>>;
  await expect.poll(async () => (await list()).total).toBe(2);
  const { entries } = await list();
  expect(entries.map((e) => [e.jobId, e.kind, e.result, e.summary?.title, e.summary?.amount])).toEqual([
    [proposalId, "line_proposal", "ok", proposal("local").line.description, "-£120.00"],
    [invoiceId, "invoice_read", "ok", "INVENTED TOOLS (TEST) LTD · INV-T-0042", "100.00 GBP"],
  ]);
  expect(entries[0]!.model).not.toBe("");
  expect(await (await fetch(page + "api/status", { headers })).json()).toMatchObject({ paused: false, app: { ok: true }, jobs: [] });
  expect((await fetch(page + "api/history")).status).toBe(403);
  // The page's switch is the same as the tray's: the flag in dataDir.
  for (const paused of [true, false]) {
    const answer = await fetch(page + "api/pause", { method: "POST", headers: { ...headers, Origin: new URL(page).origin, "Content-Type": "application/json" }, body: JSON.stringify({ paused }) });
    expect(await answer.json()).toMatchObject({ paused });
    expect(existsSync(join(reader.config.dataDir, "paused"))).toBe(paused);
  }

  expect(await reader.stop()).toBe(0);
  expect(existsSync(panelFile)).toBe(false);
  const detail = await open(reader.config.dataDir).get(entries[0]!.id);
  expect(detail!.input).toMatchObject({ line: proposal("local").line });
  expect(JSON.stringify(detail)).not.toContain("Secret Person");
  // Nothing of a document is in clear on the disk, and neither is the page's address in the log.
  for (const name of await readdir(join(reader.config.dataDir, "historial"))) {
    const raw = (await readFile(join(reader.config.dataDir, "historial", name))).toString("latin1");
    for (const word of invented) expect(raw).not.toContain(word);
  }
  for (const line of reader.lines) for (const word of [...invented, "?k="]) expect(line).not.toContain(word);
});

it("goes on working when the history cannot be written", async () => {
  const broken: HistoryStore = {
    add: async () => { throw Object.assign(new Error("INVENTED"), { reason: "unusable" }); },
    list: async () => { throw new Error("INVENTED"); },
    get: async () => null,
    remove: async () => false,
    clear: async () => 0,
    purge: async () => { throw new Error("INVENTED"); },
  };
  const reader = await start({ mode: "local" }, { history: () => broken });
  for (let i = 0; i < 2; i++) {
    const id = app.enqueue({ kind: "line_proposal", input: proposal("local") });
    expect(await app.outcome(id)).toMatchObject({ ok: true });
  }
  expect(await reader.stop()).toBe(0);
  expect(reader.lines.filter((l) => l.includes("history_write_failed") && l.includes("unusable"))).toHaveLength(2);
  for (const line of reader.lines) expect(line).not.toContain("INVENTED");
});
