// Serves the local page with invented data: node scripts/panel-demo.mjs
// Nothing here comes from a real document. The address is printed because the
// data is invented; the reader itself never prints it.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPanel } from "../src/panel/server.ts";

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
  { kind: "invoice_read", output: invoice, summary: { title: "Bramble & Finch Catering Ltd · BF-20418", amount: "£1,302.00", rows: 3, pages: null, warnings: 0 }, ms: 14_200 },
  { kind: "statement_read", output: statement, summary: { title: "Channel Isles Bank · 1 Dec 2026 – 15 Dec 2026", amount: "9,875.10", rows: 8, pages: 3, warnings: 2 }, ms: 96_400 },
  { kind: "line_proposal", output: proposal.output, input: proposal.input, summary: { title: "CARD PAYMENT B&Q ST HELIER", amount: "-£86.40", rows: null, pages: null, warnings: 0 }, ms: 2_300 },
  { kind: "invoice_read", output: warned, summary: { title: "Harbour Paper Co. · 7731", amount: "£318.45", rows: 3, pages: null, warnings: 3 }, ms: 21_800 },
  { kind: "statement_read", result: "failed", failure: "cut_off", ms: 182_000 },
  { kind: "line_proposal", result: "not_delivered", output: proposal.output, input: proposal.input, summary: { title: "CARD PAYMENT B&Q ST HELIER", amount: "-£86.40", rows: null, pages: null, warnings: 0 }, ms: 41_700 },
  { kind: "invoice_read", output: hostile, summary: { title: HOSTILE, amount: "£1.00", rows: 1, pages: null, warnings: 0 }, ms: 9_100 },
];
let serial = 0;
const record = (at, base) => ({
  id: "r" + ++serial, jobId: "j" + serial, attempt: 1, startedAt: new Date(at).toISOString(), finishedAt: new Date(at + base.ms).toISOString(),
  result: "ok", failure: null, model: GEMMA, summary: null, output: null, input: null, ...base,
});
let records = [];
for (let i = 0; i < 128; i++) records.push(record(now - (4 + i * 47) * MIN, kinds[i % kinds.length]));
for (let i = 0; i < 3; i++)
  records.push(record(now - (9000 + i * 60) * MIN, { kind: ["invoice_read", "statement_read", "line_proposal"][i], ms: 12_000, model: "", ...(i === 1 ? { result: "failed", failure: "model_unavailable" } : {}) }));

const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const entry = (full) => Object.fromEntries(Object.entries(full).filter(([key]) => key !== "input" && key !== "output"));
const history = {
  async list({ kind, result, text, before, limit = 50 }) {
    const found = records.filter(
      (r) => (!kind || r.kind === kind) && (!result || r.result === result) &&
        (!text || plain([r.summary?.title, r.summary?.amount, r.model].join(" ")).includes(plain(text))),
    );
    const start = before ? found.findIndex((r) => r.id === before) + 1 : 0;
    const page = found.slice(start, start + limit);
    return { entries: page.map(entry), next: start + limit < found.length ? page.at(-1).id : null, total: found.length };
  },
  get: async (id) => records.find((r) => r.id === id) ?? null,
  async remove(id) {
    const before = records.length;
    records = records.filter((r) => r.id !== id);
    return records.length < before;
  },
  async clear() {
    const removed = records.length;
    records = [];
    return removed;
  },
};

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
const status = () => ({
  paused: false,
  engine: { state: "ready", reason: null },
  app: { lastContactAt: new Date().toISOString(), ok: true },
  jobs: [{ kind: "statement_read", page: 1 + (Math.floor((Date.now() - now) / 4000) % 7), pages: 7 }],
});

const dataDir = mkdtempSync(join(tmpdir(), "lh-panel-demo-"));
const panel = await startPanel({ backend: { status, history, models }, dataDir, log: { info() {}, warn: (event) => console.error(event) } });
console.log(panel.url);
const alive = setInterval(() => {}, 60_000);
const stop = async () => {
  clearInterval(alive);
  await panel.close();
  rmSync(dataDir, { recursive: true, force: true });
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
