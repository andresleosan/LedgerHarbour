// Serves the local page with invented data: node scripts/panel-demo.mjs [--estado=leyendo] [--trabajos=128]
// Nothing here comes from a real document. The address is printed because the
// data is invented; the reader itself never prints it.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createHistoryStore } from "../src/panel/history.ts";
import { startPanel } from "../src/panel/server.ts";

const { values } = parseArgs({ options: { estado: { type: "string", default: "leyendo" }, trabajos: { type: "string", default: "128" } } });
const state = values.estado;
const jobs = Number(values.trabajos);
const MIN = 60_000;
const now = Date.now();
const GEMMA = "Gemma 3 12B Instruct";
const field = (over) => ({
  supplier: "Bramble & Finch Catering Ltd", invoiceNumber: "BF-20418", invoiceDate: "14/12/2026", dueDate: "13/01/2027",
  subtotal: "£1,240.00", taxAmount: "£62.00", total: "£1,302.00", currencyReference: "GBP", ...over,
});
const invoice = {
  fields: field(),
  supplierGstNumber: "0004821",
  lines: [
    { description: "Buffet lunch, 40 covers", quantity: 40, net: "£960.00", gst: "£48.00" },
    { description: "Glass hire", quantity: 80, net: "£120.00", gst: "£6.00" },
    { description: "Delivery and collection, St Helier to Gorey and back the same evening", quantity: null, net: "£160.00", gst: "£8.00" },
  ],
  textLayer: true,
  warnings: [],
};
const warned = {
  ...invoice,
  fields: field({ supplier: "Harbour Paper Co.", invoiceNumber: "7731", dueDate: null, total: "£318.45" }),
  textLayer: false,
  warnings: [
    { field: "lines", code: "sum_mismatch" },
    { field: "total", code: "sum_mismatch" },
    { field: "lines[1].net", code: "not_in_document" },
  ],
};
const HOSTILE = `<img src=x onerror="document.title='HACKED'"><script>document.title='HACKED'</script>`;
const hostile = {
  ...invoice,
  fields: field({ supplier: HOSTILE, invoiceNumber: "'\"><svg onload=alert(1)>" }),
  lines: [{ description: HOSTILE, quantity: 1, net: "£1.00", gst: "£0.05" }],
};
const movements = [
  ["01 Dec", "FASTER PAYMENT RECEIVED  L MARETT", "2,400.00", "14,310.22"],
  ["02 Dec", "DIRECT DEBIT JERSEY ELECTRICITY PLC", "-318.40", "13,991.82"],
  ["03 Dec", "CARD PAYMENT CO-OP GRANDE MARCHE ST HELIER", "-46.15", "13,945.67"],
  ["04 Dec", "STANDING ORDER RENT UNIT 4", "-1,850.00", "12,095.67"],
];
const statement = {
  bankName: "Channel Isles Bank", accountNumber: "****4471", periodStart: "1 Dec 2026", periodEnd: "15 Dec 2026",
  openingBalance: "11,910.22", closingBalance: "9,875.10",
  pages: [1, 2, 3].map((page) => ({
    page,
    openingBalance: page === 1 ? "11,910.22" : "12,095.67",
    closingBalance: page === 3 ? "" : "12,095.67",
    lines: page === 3 ? [] : movements.map(([date, description, amount, balance]) => ({ date, description, amount, balance })),
  })),
  warnings: [{ page: 2, line: 1, code: "balance_mismatch" }, { page: 3, line: null, code: "not_in_document" }],
};
const proposal = {
  input: {
    line: { date: "2026-12-04", description: "CARD PAYMENT B&Q ST HELIER", amountPence: -8640 },
    ownerText: "Pintura para el local", locale: "es", privacy: "local",
    options: [
      { id: "c1", kind: "category", label: "Reparaciones y mantenimiento" }, { id: "c2", kind: "category", label: "Material de oficina" },
      { id: "c3", kind: "category", label: "Suministros" }, { id: "o1", kind: "owner_out", label: "Retirada del propietario" },
    ],
  },
  output: { optionId: "c1", reason: "Es una compra en una tienda de bricolaje y escribiste que es pintura para el local.", ruleText: "B&Q", source: "local", externalPending: false },
};
const kinds = [
  { kind: "invoice_read", output: invoice, ms: 14_200 },
  { kind: "statement_read", output: statement, ms: 96_400 },
  { kind: "line_proposal", output: proposal.output, input: proposal.input, ms: 2_300 },
  { kind: "invoice_read", output: warned, ms: 21_800 },
  { kind: "statement_read", result: "failed", failure: "cut_off", ms: 182_000 },
  { kind: "line_proposal", result: "not_delivered", output: proposal.output, input: proposal.input, ms: 41_700 },
  { kind: "invoice_read", output: hostile, ms: 9_100 },
];
const dataDir = mkdtempSync(join(tmpdir(), "lh-panel-demo-"));
// The real history, sealed with nothing: the data is invented.
const asIs = async (bytes) => bytes;
const store = () => createHistoryStore({ dir: join(dataDir, "historial"), protector: { protect: asIs, unprotect: asIs }, logFile: join(dataDir, "registro.log") });
const history = store();
const iso = (at) => new Date(at).toISOString();
for (let i = 0; i < jobs; i++) {
  const { ms, ...base } = kinds[i % kinds.length];
  const at = now - (4 + i * 47) * MIN;
  await history.add({ jobId: "j" + i, attempt: 1, startedAt: iso(at - ms), finishedAt: iso(at), ms, result: "ok", failure: null, model: GEMMA, output: null, input: null, ...base });
}
if (jobs > 5) {
  // Known only from the log, from before there was a history.
  const line = (event, i, at, more) => JSON.stringify({ time: iso(at), event, jobId: "old" + i, kind: ["invoice_read", "statement_read"][i], attempt: 1, ...more }) + "\n";
  const at = now - jobs * 47 * MIN;
  writeFileSync(join(dataDir, "registro.log"), line("job_started", 0, at) + line("job_done", 0, at + 12_000, { ms: 12_000, status: "ok" }) + line("job_started", 1, at) + line("job_done", 1, at + 9_000, { ms: 9_000, status: "model_unavailable" }));
}

const ok = (tokensPerSecond) => ({ state: "ok", at: new Date(now).toISOString(), tokensPerSecond });
const view = {
  models: [
    { id: "gemma", name: GEMMA, source: "LedgerHarbour-Models", sizeMb: 7480, images: true, isDefault: true, test: ok(48.2) },
    { id: "qwen-vl", name: "Qwen2.5 VL 7B Instruct", source: "LM Studio", sizeMb: 5620, images: true, isDefault: false, test: { state: "none" } },
    { id: "qwen", name: "Qwen3 4B", source: "LM Studio", sizeMb: 2560, images: false, isDefault: false, test: ok(121) },
    { id: "big", name: "Mistral Small 3.2 24B Instruct", source: "LM Studio", sizeMb: 15_300, images: true, isDefault: false, test: { state: "failed", at: new Date(now).toISOString(), reason: "vram" } },
  ],
  choices: [
    { kind: "invoice_read", modelId: "gemma", pendingModelId: null },
    { kind: "statement_read", modelId: "gemma", pendingModelId: null },
    { kind: "line_proposal", modelId: "qwen", pendingModelId: null },
  ],
  loadedId: "gemma",
};
const models = {
  view: async () => structuredClone(view),
  async choose(kind, modelId) {
    const model = view.models.find((m) => m.id === modelId);
    if (!model) return "unknown_model";
    if (kind !== "line_proposal" && !model.images) return "needs_images";
    const choice = view.choices.find((c) => c.kind === kind);
    if (model.test.state === "ok") {
      Object.assign(choice, { modelId, pendingModelId: null });
      return null;
    }
    choice.pendingModelId = modelId;
    model.test = { state: "queued" };
    setTimeout(() => { model.test = { state: "running" }; }, 5_000);
    setTimeout(() => {
      model.test = modelId === "big" ? { state: "failed", at: new Date().toISOString(), reason: "vram" } : ok(74.6);
      Object.assign(choice, modelId === "big" ? { pendingModelId: null } : { modelId, pendingModelId: null });
    }, 11_000);
    return null;
  },
  rescan: () => new Promise((resolve) => setTimeout(resolve, 800)),
};
const since = iso(now - 72_000);
const reading = [{ kind: "statement_read", page: 3, pages: 7, since }];
const ready = { state: "ready", reason: null };
const STATES = {
  leyendo: { jobs: reading },
  tanda: { jobs: [1, 2, 3].map(() => ({ kind: "invoice_read", page: null, pages: null, since })) },
  libre: {},
  cargando: { engine: { state: "starting", reason: null } },
  pausa: { paused: true, engine: { state: "stopped", reason: null } },
  "pausa-leyendo": { paused: true, jobs: reading },
  tarjeta: { engine: { state: "stopped", reason: "vram" } },
  documentos: { engine: { state: "ready", reason: "documents_denied" } },
  "sin-conexion": { app: { lastContactAt: iso(now - 25 * MIN), ok: false, failure: "network" } },
  rechazado: { app: { lastContactAt: iso(now - MIN), ok: false, failure: "401" } },
  modelo: { models: [{ name: GEMMA, state: "changed", at: iso(now - 90 * MIN) }] },
};
if (!Object.hasOwn(STATES, state)) throw new Error("--estado: " + Object.keys(STATES).join(", "));
let paused = STATES[state].paused ?? false;
const status = () => ({ engine: ready, app: { lastContactAt: iso(Date.now()), ok: true, failure: null }, jobs: [], ...STATES[state], paused });
const pause = async (value) => void (paused = value);
const audit = {
  page: async () => ({
    items: [
      { seq: 2, at: iso(now - 4 * MIN), type: "job", title: "Factura o recibo", summary: "Leída por dos modelos y entregada", lines: ["Leyeron: " + GEMMA + " y Muse Glimmer 1.5", "No salió nada de este PC"], reader: "Lector 0.1.0", hash: "3f".repeat(32) },
      { seq: 1, at: iso(now - 51 * MIN), type: "job", title: "Extracto", summary: "Leído y entregado", lines: ["No salió nada de este PC"], reader: "Lector 0.1.0", hash: "a7".repeat(32) },
    ],
    total: 2, next: null, state: { ok: true, title: "Completo, sin cambios", problems: [], notes: [], waiting: 0 },
  }),
  csv: async () => "numero;fecha\r\n",
};

const panel = await startPanel({ backend: { status, pause, history, models, audit }, dataDir, log: { info() {}, warn: (event) => console.error(event) } });
console.log(panel.url);
const alive = setInterval(() => {}, 60_000);
const stop = async () => {
  clearInterval(alive);
  await panel.close();
  rmSync(dataDir, { recursive: true, force: true });
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
