import { createCanvas } from "@napi-rs/canvas";
import { expect, it, vi } from "vitest";
import type { InvoiceReading, StatementReadingOutput } from "../src/contract.ts";
import { createPipelines } from "../src/commands.ts";
import { loadConfig } from "../src/config.ts";
import type { LocalRuntime } from "../src/model/runtime.ts";
import { createOcrReader } from "../src/model/ocr-client.ts";
import { makeEngines, type makeRuntime } from "../src/main.ts";
import { invoiceNotFound, statementNotFound, type IndependentReader } from "../src/pipelines/independent.ts";
import { readDocument } from "../src/pipelines/read.ts";
import { LlmError, type LlmClient } from "../src/types.ts";

// Another model's text of a photo: it confirms the values read, or the paper waits for a person.

const invoice = {
  fields: {
    supplier: "Brackenfold Joinery (TEST)", invoiceNumber: "INV-58193", invoiceDate: "9 Feb 2026", dueDate: "10 Mar 2026",
    subtotal: "2,354.75", taxAmount: "117.74", total: "2,472.49", currencyReference: "GBP",
  },
  supplierGstNumber: "GST-TEST-301296",
  lines: [{ description: "Safety gloves pair", quantity: 1, net: "2,354.75", gst: "117.74" }],
};
const lines = invoice.lines.map((line, index) => ({ line, index }));
const invoiceText = [
  "BRACKENFOLD JOINERY (TEST)     INVOICE", "GST registration GST-TEST-301296", "Document no:", "INV-58193", "9 Feb 2026", "10 Mar 2026",
  "| Safety gloves  pair | 1 | 2,354.75 | 117.74 |", "Subtotal 2,354.75", "GST 5% 117.74", "Total GBP 2,472.49",
].join("\n");

it("finds an invoice's values in the text however its table is written, and names each one that is not there", () => {
  expect(invoiceNotFound(invoiceText, invoice, lines, ".")).toEqual([]);
  expect(invoiceNotFound(invoiceText.replace(/\| /g, "<td>").replace(/ \|/g, "</td>"), invoice, lines, ".")).toEqual([]);
  // The measured mistake: both readings of one model gave this date and this number.
  const wrong = { ...invoice, supplierGstNumber: "GST-TEST-301295", fields: { ...invoice.fields, invoiceDate: "8 Feb 2026" } };
  expect(invoiceNotFound(invoiceText, wrong, lines, ".")).toEqual(["supplierGstNumber", "invoiceDate"]);
  const line = { ...invoice.lines[0], description: "Safety glove pair", net: "2,354.76" };
  expect(invoiceNotFound(invoiceText, invoice, [{ line, index: 3 }], ".")).toEqual(["lines[3].description", "lines[3].net"]);
});

const row = (date: string, description: string, amount: string, balance: string) => ({ date, description, amount, balance });
const page = {
  page: 1, openingBalance: "100.00", closingBalance: "70.00",
  lines: [row("01/08/2026", "TAXI TEST 448", "-10.00", "90.00"), row("02/08/2026", "HOTEL FICT 104", "-25.00", "65.00"), row("02/08/2026", "SHOP FICT 7", "5.00", "70.00")],
};
const header = { bankName: "Bank of Testville", accountNumber: "0001-2345", periodStart: "01/08/2026", periodEnd: "31/08/2026" };
const top = "Bank of Testville\nAccount 0001-2345\nPeriod 01/08/2026 to 31/08/2026\nBrought forward 100.00\n";
const inRows = top + "01/08/2026 TAXI TEST 448 10.00 90.00\n02/08/2026 HOTEL FICT 104 25.00 65.00\n02/08/2026 SHOP FICT 7 5.00 70.00\nCarried forward 70.00";

it("a statement is found in its rows, in rows whose columns came out apart, and in wrapped rows", () => {
  expect(statementNotFound(inRows, page, header)).toEqual([]);
  const apart = top + "01/08/2026 TAXI TEST 448\n02/08/2026 HOTEL FICT 104\n02/08/2026 SHOP FICT 7\n10.00\n25.00\n5.00\nBalance\n90.00\n65.00\n70.00\n70.00";
  expect(statementNotFound(apart, page, header)).toEqual([]);
  const wrapped = top + "1 Aug TAXI TEST 10.00 90.00\n2026 448\n2 Aug HOTEL 25.00 65.00\n2026 FICT 104\nSHOP FICT 7 5.00 70.00";
  expect(statementNotFound(wrapped, page, header)).toEqual([]);
});
it("a date of another row, a digit of a description, a swapped order or a missing balance is not found", () => {
  const change = (i: number, over: Partial<ReturnType<typeof row>>) => ({ ...page, lines: page.lines.map((l, k) => (k === i ? { ...l, ...over } : l)) });
  // 02/08 is printed on the page, but not on that row.
  expect(statementNotFound(inRows, change(0, { date: "02/08/2026" }), header)).toContain(0);
  expect(statementNotFound(inRows, change(0, { description: "TAXI TEST 449" }), header)).toContain(0);
  expect(statementNotFound(inRows, change(0, { amount: "-25.00" }), header)).toEqual([null]);
  expect(statementNotFound(inRows, { ...page, closingBalance: "71.00" }, header)).toEqual([null]);
  expect(statementNotFound(inRows, page, { ...header, accountNumber: "0001-2346" })).toEqual([null]);
  expect(statementNotFound(inRows, page, { ...header, bankName: "Bank of Test" + "burg" })).toEqual([null]);
  // Printed without its year: the year has to be somewhere on the page.
  const short = inRows.replace("01/08/2026 TAXI", "1 Aug TAXI");
  expect(statementNotFound(short, change(0, { date: "2026-08-01" }), header)).toEqual([]);
  expect(statementNotFound(short, change(0, { date: "3026-08-01" }), header)).toContain(0);
});

// ------------------------------------------------------------ in the pipeline

/** A sharp invented photo, larger than the reduced copy of the second reading. */
function photo() {
  const canvas = createCanvas(1000, 1400);
  const x = canvas.getContext("2d");
  x.fillStyle = "white";
  x.fillRect(0, 0, 1000, 1400);
  x.fillStyle = "black";
  x.font = "20px sans-serif";
  for (let y = 40; y < 1380; y += 26) x.fillText("Invented print 0123456789 row " + y, 30, y);
  return { mimeType: "image/jpeg" as const, bytes: new Uint8Array(canvas.toBuffer("image/jpeg", 95)) };
}
/** Both readings of the main model give the same answer, right or wrong. */
function agreeing(value: Record<string, unknown>): LlmClient {
  const { fields, ...rest } = value as { fields?: Record<string, unknown>; [key: string]: unknown };
  return {
    supportsImages: true,
    completeJson: async (request) => {
      const focused = request.user.startsWith("Invoice image") || request.user.startsWith("Statement page");
      if (!focused) return request.parse.parse(value);
      if (!fields) {
        const { openingBalance, closingBalance, lines } = (value as { pages: (typeof page)[] }).pages[0];
        return request.parse.parse({ openingBalance, closingBalance, lines: lines.map(({ date, amount, balance }) => ({ date, amount, balance })) });
      }
      const { invoiceNumber, invoiceDate, dueDate, subtotal, taxAmount, total } = fields;
      return request.parse.parse({
        invoiceNumber, invoiceDate, dueDate, subtotal, taxAmount, total, supplierGstNumber: rest.supplierGstNumber,
        lines: invoice.lines.map(({ net, gst }) => ({ net, gst })), paperKind: rest.paperKind, payment: rest.payment,
      });
    },
  };
}
const answer = { ...invoice, paperKind: "invoice", payment: "unpaid" };
const says = (...texts: (string | Error)[]) => {
  const readText = vi.fn(async () => {
    const next = texts.length > 1 ? texts.shift()! : texts[0];
    if (next instanceof Error) throw next;
    return next;
  });
  return { readText } satisfies IndependentReader;
};
const readInvoice = async (value: Record<string, unknown>, independent?: IndependentReader | null) =>
  (await readDocument("invoice_read", photo(), agreeing(value), { independent })).output as InvoiceReading;

it("a photo whose values the other model also saw is marked, after one look at the page and one at its foot", async () => {
  const other = says(invoiceText);
  const output = await readInvoice(answer, other);
  expect(output).toMatchObject({ independentReading: true, warnings: [], checks: { secondReader: true, evidence: false } });
  expect(other.readText).toHaveBeenCalledTimes(2);
});
it("a mistake both readings share is caught: the field is flagged and the photo is not proven", async () => {
  const output = await readInvoice({ ...answer, fields: { ...invoice.fields, invoiceDate: "8 Feb 2026" } }, says(invoiceText));
  expect(output.independentReading).toBe(false);
  expect(output.warnings).toEqual([{ field: "invoiceDate", code: "readers_disagree" }]);
  // Never corrected with what the other model read.
  expect(output.fields.invoiceDate).toBe("2026-02-08");
});
it("what the other model left out of the whole page is looked for in its halves", async () => {
  const other = says(invoiceText.replace("INV-58193", ""), "INV-58193", "nothing");
  expect(await readInvoice(answer, other)).toMatchObject({ independentReading: true, warnings: [] });
  // Whole, two sides, and the foot of a page about to be called unpaid.
  expect(other.readText).toHaveBeenCalledTimes(4);
});
it("when the other model fails the photo is read as always and is not proven; without one nothing is said", async () => {
  const failed = await readInvoice(answer, says(new LlmError("model_unavailable")));
  expect(failed).toMatchObject({ independentReading: false, warnings: [], fields: { ...invoice.fields, invoiceDate: "2026-02-09", dueDate: "2026-03-10" } });
  expect(await readInvoice(answer, says(new LlmError("cut_off")))).toMatchObject({ independentReading: false });
  expect(await readInvoice(answer, null)).not.toHaveProperty("independentReading");
});
it("a dollar photo read as pounds is not proven, whatever else agrees", async () => {
  const pounds = { ...answer, fields: { ...invoice.fields, currencyReference: "GBP" } };
  expect(await readInvoice(pounds, says(invoiceText))).toMatchObject({ independentReading: true, warnings: [] });
  const dollars = await readInvoice(pounds, says(invoiceText + "\nAll prices in USD"));
  expect(dollars).toMatchObject({ independentReading: false, warnings: [{ field: "currencyReference", code: "readers_disagree" }] });
  expect(dollars.fields.currencyReference).toBe("GBP");
  // Only the foot of the page shows it.
  expect(await readInvoice(pounds, says(invoiceText, "Pay $77.00 by wire"))).toMatchObject({ independentReading: false });
});
it("a paid mark the other model copied stops an 'unpaid' both readings gave", async () => {
  expect((await readInvoice(answer, says(invoiceText + "\nPAID"))).paper).toEqual({ kind: "invoice", payment: "unsure" });
});
it("a statement photo says what proves it", async () => {
  const value = { ...header, openingBalance: "100.00", closingBalance: "70.00", pages: [page] };
  const read = async (independent?: IndependentReader) =>
    (await readDocument("statement_read", photo(), agreeing(value), { independent })).output as StatementReadingOutput;
  expect(await read(says(inRows))).toMatchObject({ textEvidence: false, independentReading: true, warnings: [] });
  const alone = await read();
  expect(alone).toMatchObject({ textEvidence: false, warnings: [] });
  expect(alone).not.toHaveProperty("independentReading");
  const other = await read(says(inRows.replace("FICT 104", "FICT 164")));
  expect(other).toMatchObject({ textEvidence: false, independentReading: false, warnings: [{ page: 1, line: 1, code: "readers_disagree" }] });
});

it("a half that makes the other model repeat itself is looked at again without its blank part", async () => {
  const other = says(invoiceText.replace("INV-58193", ""), "nothing", new LlmError("cut_off"), "INV-58193", "Pay by bank transfer");
  expect(await readInvoice(answer, other)).toMatchObject({ independentReading: true, warnings: [] });
  expect(other.readText).toHaveBeenCalledTimes(5);
});
it("dated opening and closing balance rows copied as movements are left out; anything else without an amount stays", async () => {
  const row = (description: string, balance: string, amount = "") => ({ date: "01/08/2026", description, amount, balance });
  const read = async (first: object, last: object) => {
    const value = { ...header, openingBalance: "100.00", closingBalance: "70.00", pages: [{ ...page, lines: [first, ...page.lines, last] }] };
    return (await readDocument("statement_read", photo(), agreeing(value), { independent: says(inRows) })).output as StatementReadingOutput;
  };
  const good = await read(row("Opening balance", page.openingBalance), row("Balance carried forward", page.closingBalance));
  expect(good).toMatchObject({ independentReading: true, warnings: [] });
  expect(good.pages[0].lines.map((l) => l.description)).toEqual(page.lines.map((l) => l.description));
  // A balance that is not the page's own, or another description: kept, and flagged.
  for (const kept of [row("Opening balance", "999.00"), row("BALANCE STREET CAFE", page.openingBalance)]) {
    const output = await read(kept, row("Closing balance", page.closingBalance));
    expect(output.pages[0].lines).toHaveLength(page.lines.length + 1);
    expect(output.warnings.length).toBeGreaterThan(0);
  }
});

// ------------------------------------------------------------------ client

const endpoint = () => ({ baseUrl: "http://127.0.0.1:9/v1", apiKey: "synthetic" });
const reply = (content: string, finish = "stop") => Response.json({ choices: [{ finish_reason: finish, message: { content } }] });
it("starts the engine, sends the image and returns its text; a cut, empty or failed answer is an error", async () => {
  const ready = vi.fn(async () => undefined);
  const send = vi.fn<typeof fetch>(async () => reply("Total 1.00"));
  const image = new Uint8Array([255, 216, 255]);
  expect(await createOcrReader(ready, endpoint, send).readText(image)).toBe("Total 1.00");
  expect(ready).toHaveBeenCalledTimes(1);
  expect(new Headers(send.mock.calls[0][1]?.headers).get("authorization")).toBe("Bearer synthetic");
  expect(JSON.parse(String(send.mock.calls[0][1]?.body)).messages[0].content[0].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
  const reading = (response: () => Response | Promise<Response>) => createOcrReader(ready, endpoint, async () => response()).readText(image);
  await expect(reading(() => reply("Total Total", "length"))).rejects.toMatchObject({ reason: "cut_off" });
  await expect(reading(() => reply(" "))).rejects.toMatchObject({ reason: "invalid_answer" });
  await expect(reading(() => new Response(null, { status: 500 }))).rejects.toMatchObject({ reason: "model_unavailable" });
  await expect(reading(() => Promise.reject(new Error("offline")))).rejects.toMatchObject({ reason: "model_unavailable" });
  const busy = vi.fn(async () => { throw new Error("vram"); });
  const never = vi.fn<typeof fetch>();
  await expect(createOcrReader(busy, endpoint, never).readText(image)).rejects.toThrow("vram");
  expect(never).not.toHaveBeenCalled();
  await expect(createOcrReader(ready, () => ({ baseUrl: "http://192.0.2.1/v1", apiKey: null }), never).readText(image)).rejects.toThrow();
});

// ----------------------------------------------------------------- engines

it("the other model has its own engine beside the main one, starts only when asked and stops with it", async () => {
  const log = { info: vi.fn(), warn: vi.fn() };
  const config = loadConfig("config.example.json");
  const made: { config: Parameters<typeof makeRuntime>[0]; options: Parameters<typeof makeRuntime>[2]; runtime: LocalRuntime; ready: boolean }[] = [];
  const make: typeof makeRuntime = (c, _log, options) => {
    const entry = { config: c, options, ready: false } as (typeof made)[number];
    entry.runtime = {
      identifier: "x", reason: () => null, device: () => null, tokensPerSecond: () => null,
      endpoint: () => ({ baseUrl: "http://127.0.0.1:9/v1", apiKey: null }),
      state: () => (entry.ready ? "ready" : "stopped"),
      ensureReady: async () => void (entry.ready = true),
      stop: vi.fn(async () => void (entry.ready = false)),
    };
    made.push(entry);
    return entry.runtime;
  };
  // Not configured: one engine, nothing independent.
  const alone = makeEngines(config, log, {}, make);
  expect(alone.independent).toBeNull();
  alone.runtimeFor(config);
  expect(made).toHaveLength(1);
  made.length = 0;
  const extra = { model: "~/M/ocr.gguf", mmproj: "~/M/ocr-mmproj.gguf", contextLength: 8192, vramMb: 2400, vramMarginMb: 400 };
  const { runtimeFor, independent } = makeEngines({ ...config, independentReader: extra }, log, {}, make);
  const runtime = runtimeFor(config);
  const [ocr, main] = made;
  expect(ocr.config.runtime).toMatchObject({
    allowCpu: false, minFreeVramMb: 2800,
    llamaServer: { model: extra.model, mmproj: extra.mmproj, expertLayers: 0, executable: config.runtime.llamaServer!.executable },
  });
  expect(main.config.runtime.llamaServer!.model).toBe(config.runtime.llamaServer!.model);
  // Its memory is kept free until it is loaded.
  expect(main.options!.reserveMb!()).toBe(2400);
  await runtime.ensureReady();
  expect(ocr.ready).toBe(false);
  await ocr.runtime.ensureReady();
  expect(main.options!.reserveMb!()).toBe(0);
  expect(independent).not.toBeNull();
  await runtime.stop();
  expect([ocr.ready, main.ready]).toEqual([false, false]);
  // Another model chosen by the owner gets the same companion: same reserve, and it stops with it.
  const chosen = { ...config, runtime: { ...config.runtime, llamaServer: { ...config.runtime.llamaServer!, model: "~/M/other.gguf" } } };
  const second = runtimeFor(chosen);
  expect(made).toHaveLength(3);
  expect(made[2].config.runtime.llamaServer!.model).toBe("~/M/other.gguf");
  expect(made[2].options!.reserveMb!()).toBe(2400);
  await Promise.all([second.ensureReady(), ocr.runtime.ensureReady()]);
  await second.stop();
  expect([ocr.ready, made[2].ready]).toEqual([false, false]);
});
it("the job pipelines hand it to every reading", async () => {
  const other = says("x");
  const read = vi.fn(async () => ({ kind: "invoice_read", output: {} }) as never);
  const pipelines = createPipelines({ egress: { enabled: () => false } as never, log: { info() {}, warn() {} }, read, independent: other });
  const deps = { llm: {} as LlmClient, ctx: { signal: new AbortController().signal, progress() {}, betweenSteps: async () => undefined } };
  await pipelines.invoice_read(photo(), deps);
  await pipelines.statement_read(photo(), deps);
  for (const call of read.mock.calls as unknown[][]) expect(call[3]).toMatchObject({ independent: other });
});
