// Two pretend local models read the same invoice, one after the other. Everything is invented.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas } from "@napi-rs/canvas";
import PDFDocument from "pdfkit";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPipelines } from "../src/commands.ts";
import { invoiceReadingSchema, type DocumentInput } from "../src/contract.ts";
import { createBatch } from "../src/double/batch.ts";
import type { AuditStep, Matcher, ReaderPair, ReaderRole } from "../src/double/types.ts";
import { createEgressBoundary } from "../src/egress/boundary.ts";
import type { CodexQuestion, CodexResponder } from "../src/egress/codex-responder.ts";
import { parseEgressConfig } from "../src/egress/config.ts";
import { sha256 } from "../src/egress/ledger.ts";
import { currencyCode } from "../src/pipelines/evidence.ts";
import { LlmError, type JobFile, type LlmClient, type LlmRequest } from "../src/types.ts";
import { isFinder, type Sensitive } from "./support/local-model.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lh-twice-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const ROWS = [
  "INVOICE",
  "Brindlewick Timber   Invoice No: INV-T-0077",
  "Invoice date: 12/11/2026   Due date: 12/12/2026",
  "Served by Quorrin Vellacott for Osmeric Thripp",
  "Oak decking   2   100.00",
  "Subtotal   £100.00",
  "GST   £20.00",
  "Total   £120.00",
];
async function pdf(printed = ROWS): Promise<JobFile> {
  const doc = new PDFDocument({ autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  doc.addPage().fontSize(9);
  printed.forEach((row, i) => doc.text(row, 40, 50 + i * 16, { lineBreak: false }));
  doc.end();
  await done;
  return { mimeType: "application/pdf", bytes: new Uint8Array(Buffer.concat(chunks)) };
}
function photo(): JobFile {
  const canvas = createCanvas(1000, 1400);
  const x = canvas.getContext("2d");
  x.fillStyle = "#fff";
  x.fillRect(0, 0, 1000, 1400);
  x.fillStyle = "#000";
  x.font = "20px sans-serif";
  for (let i = 0; i < 40; i++) x.fillText("Invented row " + i + " | 12.34 | ABCDEFG", 40, 40 + i * 32);
  return { mimeType: "image/jpeg", bytes: new Uint8Array(canvas.toBuffer("image/jpeg", 92)) };
}
const LINE = { description: "Oak decking", quantity: 2, net: "100.00", gst: "" };
const invoice = (over: Record<string, string> = {}, lines = [LINE]) => ({
  fields: {
    supplier: "Brindlewick Timber", invoiceNumber: "INV-T-0077", invoiceDate: "12/11/2026", dueDate: "12/12/2026", subtotal: "100.00", taxAmount: "20.00", total: "120.00", currencyReference: "GBP", ...over,
  },
  supplierGstNumber: "",
  lines,
  paperKind: "invoice",
  payment: "unsure",
});

type Kind = "find" | "copy" | "read" | "again" | "payment" | "own";
const kindOf = (request: LlmRequest<unknown>): Kind => {
  const properties = (request.schema.properties ?? {}) as Record<string, unknown>;
  return isFinder(request) ? "find" : "rows" in properties ? "copy" : "v1" in properties ? "again" : "paymentNote" in properties ? "payment" : "number" in properties ? "own" : "read";
};
interface Model {
  reads: unknown;
  finds?: Sensitive[] | Error;
  /** The answer to a narrow question, by what is asked. */
  again?: (question: string) => string;
  /** The rows it copies of a photo. */
  copies?: string[];
  /** What it copies about a payment when that is looked for. */
  paymentNote?: string;
  /** How many papers it sees in a photo. */
  papers?: number | "nonsense";
  /** What it copies of a paper that is not an invoice when its number and date are asked for apart. */
  own?: { number: string; date: string; total: string };
}
function setup(models: Record<ReaderRole, Model | Error>, { hybrid = false, order = ["first", "second"] as [ReaderRole, ReaderRole], matcher = null as Matcher | null, codex = (text: string): unknown => text && invoice() } = {}) {
  const calls: string[] = [];
  let loaded: ReaderRole = order[0];
  let swaps = 0;
  const llm = (role: ReaderRole, model: Model): LlmClient => ({
    supportsImages: true,
    completeJson: async (request) => {
      // Asked after each reading of a photo, and not listed among the calls.
      if ("papers" in (request.schema.properties as object)) return request.parse.parse({ papers: model.papers ?? 1 });
      const kind = kindOf(request as LlmRequest<unknown>);
      calls.push(role + " " + kind);
      if (kind === "own") return request.parse.parse(model.own);
      if (kind === "find") {
        if (model.finds instanceof Error) throw model.finds;
        return request.parse.parse({ items: (model.finds ?? []).filter(({ value }) => request.user.includes(value)) });
      }
      if (kind === "copy") return request.parse.parse({ rows: model.copies ?? ROWS });
      if (kind === "payment") {
        const none = { invoiceDate: "", dueDate: "", subtotal: "", taxAmount: "", total: "", lines: [], amountPaid: "", amountDue: "" };
        return request.parse.parse({ ...none, paymentNote: model.paymentNote ?? "", paperKind: "invoice", payment: "unpaid" });
      }
      if (kind === "read") return request.parse.parse(model.reads);
      const asked = [...request.system.matchAll(/(v\d+) = ([^;]+?)(?=;|\. Use)/g)];
      return request.parse.parse(Object.fromEntries(asked.map(([, key, question]) => [key, model.again?.(question) ?? ""])));
    },
  });
  const readers: ReaderPair = {
    nameOf: (role) => (role === "first" ? "Model A" : "Model B"),
    order: () => order,
    async use(role, work) {
      const model = models[role];
      if (model instanceof Error) throw model;
      if (role !== loaded) swaps++;
      loaded = role;
      return work(llm(role, model));
    },
  };
  const lose = (role: ReaderRole) => {
    const { use } = readers;
    let left = 1;
    readers.use = async (asked, work, signal) => {
      if (asked === role && left-- <= 0) throw new LlmError("model_unavailable");
      return use(asked, work, signal);
    };
  };
  const steps: AuditStep[] = [];
  const questions: CodexQuestion[] = [];
  const ask = vi.fn(async (question: CodexQuestion) => {
    questions.push(question);
    const { text } = JSON.parse(question.prompt.slice(question.prompt.indexOf("Packet:\n") + 8)) as { text: string };
    return { value: codex(text) };
  });
  const log = { info: vi.fn(), warn: vi.fn() };
  const egress = createEgressBoundary(
    parseEgressConfig({ mode: "hybrid", approval: "auto", exchangeDir: join(root, "Intercambio"), stateDir: join(root, "Salida"), responder: { kind: "codex" } }),
  );
  const pipelines = createPipelines({ egress, log, matcher, responder: { ask } as unknown as CodexResponder });
  const input: DocumentInput = { mimeType: "application/pdf", ...(hybrid ? { privacy: "hybrid", scope: "a1b2c3d4e5f60718293a4b5c" } : {}) };
  const read = async (file: JobFile, signal = new AbortController().signal, via = readers) => {
    const out = await pipelines.invoice_read(
      file,
      { llm: {} as LlmClient, ctx: { signal, progress() {}, betweenSteps: async () => {} }, readers: via, audit: { step: (step) => void steps.push(step), close() {} } },
      input,
    );
    return invoiceReadingSchema.parse(out);
  };
  return { read, readers, calls, steps, questions, egress, log, lose, swaps: () => swaps };
}
const NOTHING_PRIVATE = /brindlewick|inv-t|oak|100\.00|120\.00|quorrin|thripp/i;

it("both agree: one reading each, one change of model, and nothing left to ask", async () => {
  const s = setup({ first: { reads: invoice() }, second: { reads: invoice({ currencyReference: "£", supplier: "BRINDLEWICK TIMBER" }) } });
  const out = await s.read(await pdf());
  expect(s.calls).toEqual(["first read", "second read"]);
  expect(s.swaps()).toBe(1);
  expect(out).toMatchObject({
    fields: { supplier: "Brindlewick Timber", total: "120.00" },
    warnings: [],
    checks: { evidence: true, sums: true },
    crossCheck: { readers: ["Model A", "Model B"], complete: true, choices: [] },
  });
  expect(s.steps.map(({ step, by, ok }) => [step, by, ok])).toEqual([["read", "Model A", true], ["read", "Model B", true], ["compare", "program", true]]);
  expect(JSON.stringify(s.steps)).not.toMatch(NOTHING_PRIVATE);
});

it("what is printed and the exact sums settle a difference without asking again; other words are paired by the small model", async () => {
  const match = vi.fn<Matcher["match"]>(async ({ fields }) => ({ same: fields.map((f) => f.field), lines: [] }));
  const s = setup(
    { first: { reads: invoice({ invoiceDate: "12/01/2026", total: "126.00" }) }, second: { reads: invoice({ supplier: "Brindlewick Timbers" }, [LINE, { ...LINE, description: "GST", net: "20.00" }]) } },
    { matcher: { name: "Small", match } },
  );
  const out = await s.read(await pdf());
  expect(out).toMatchObject({ fields: { supplier: "Brindlewick Timber", invoiceDate: "12/11/2026", total: "120.00" } });
  // The tax row the second one took for a line is kept, for the person to look at: neither reading ties by itself.
  expect(out.lines).toHaveLength(2);
  expect(out.warnings).toContainEqual({ field: "lines", code: "readers_disagree" });
  expect(out.crossCheck!.choices).toEqual([]);
  expect(match).toHaveBeenCalledOnce();
  expect(s.calls).toEqual(["first read", "second read"]);
  expect(s.steps.at(-1)).toMatchObject({ step: "compare", by: "program", settled: expect.arrayContaining(["invoiceDate", "total"]) });

  // On a photo only the sums can tell; and a reading that ties decides which lines there are.
  const p = setup({ first: { reads: invoice() }, second: { reads: invoice({ total: "126.00" }, [LINE, { ...LINE, description: "GST", net: "20.00" }]) } });
  const seen = await p.read(photo());
  expect(seen).toMatchObject({ fields: { total: "120.00" }, lines: [{ description: "Oak decking" }], warnings: [], crossCheck: { choices: [] } });
  expect(seen.independentReading).toBeUndefined();
});

it("a photo nothing proves: asked again closer, then the other model, and at last the person chooses", async () => {
  const stubborn = { first: { reads: invoice({ invoiceDate: "12/11/2026" }), again: () => "12/11/2026" }, second: { reads: invoice({ invoiceDate: "13/11/2026" }), again: () => "13/11/2026" } };
  const s = setup(stubborn);
  const out = await s.read(photo());
  expect(s.calls).toEqual(["first read", "second read", "second again", "first again"]);
  expect(s.swaps()).toBe(2);
  expect(out.warnings).toEqual([{ field: "invoiceDate", code: "readers_disagree" }]);
  expect(out.crossCheck!.choices).toEqual([{ field: "invoiceDate", values: [{ value: "12/11/2026", readers: [0] }, { value: "13/11/2026", readers: [1] }] }]);
  // One that sees it differently up close agrees with the other: two models, settled.
  const t = setup({ ...stubborn, second: { ...stubborn.second, again: () => "12 Nov 2026" } });
  expect(await t.read(photo())).toMatchObject({ fields: { invoiceDate: "12/11/2026" }, warnings: [], crossCheck: { choices: [] } });
  // Each one changing to what the other read proves nothing.
  const u = setup({ first: { ...stubborn.first, again: () => "13/11/2026" }, second: { ...stubborn.second, again: () => "12/11/2026" } });
  expect((await u.read(photo())).crossCheck!.choices).toHaveLength(1);
  // One that cannot be loaded again leaves the other's word.
  const v = setup({ ...stubborn, second: { ...stubborn.second, again: () => "12/11/2026" } });
  v.lose("first");
  expect(await v.read(photo())).toMatchObject({ fields: { invoiceDate: "12/11/2026" }, warnings: [] });
});

it("the result is the same whichever model the card had, also in hybrid mode", async () => {
  const models = (): Record<ReaderRole, Model> => ({
    first: { reads: invoice({ invoiceNumber: "INV-T-0071", supplier: "Quorrim Care", currencyReference: "$" }), again: (question) => (/invoice number/.test(question) ? "INV-T-0077" : "") },
    second: { reads: invoice({ supplier: "Quorrin Care", currencyReference: "USD", invoiceDate: "13/11/2026" }), again: (question) => (/invoice number/.test(question) ? "INV-T-0071" : "") },
  });
  // Of a photo the answer from outside only sees what one model copied, and each copies it its own way.
  const copied = models();
  for (const [role, number] of [["first", "INV-T-0071"], ["second", "INV-T-0077"]] as const) copied[role].copies = ROWS.map((row) => row.replace("INV-T-0077", number));
  const codex = (text: string) => invoice({ invoiceNumber: /INV-T-\d+/.exec(text)?.[0] ?? "", supplier: "", currencyReference: "GBP" });
  for (const [hybrid, file, open] of [[false, photo(), ["supplier", "invoiceNumber", "invoiceDate"]], [false, await pdf(), ["supplier"]], [true, await pdf(), ["supplier"]], [true, photo(), []]] as const) {
    const [one, other] = await Promise.all(
      ([["first", "second"], ["second", "first"]] as [ReaderRole, ReaderRole][]).map((order) => setup(hybrid && file.mimeType === "image/jpeg" ? copied : models(), { hybrid, order, codex }).read(file)),
    );
    expect(other).toEqual(one);
    expect(one.crossCheck!.readers.slice(0, 2)).toEqual(["Model A", "Model B"]);
    if (!hybrid) expect(one.crossCheck!.choices.map(({ field }) => field)).toEqual(open);
  }
});

it("a photo of a supplier with a tax number and no tax waits: its foot may be out of the picture", async () => {
  const cut = (taxAmount: string, supplierGstNumber = "0036611") => ({ reads: { ...invoice({ subtotal: "", taxAmount, total: "100.00" }), supplierGstNumber } });
  const said = async (model: Model, file = photo()) => (await setup({ first: model, second: model }).read(file)).warnings;
  expect(await said(cut(""))).toEqual([{ field: "taxAmount", code: "not_in_document" }]);
  expect(await said(cut("", ""))).toEqual([]);
  expect(await said(cut("0.00"))).toEqual([]);
  // The text of a PDF shows whether there is any.
  expect(await said(cut(""), await pdf([...ROWS.slice(0, 5), "Total   £100.00", "GST No 0036611"]))).toEqual([]);
});

it("a paper that is not an invoice is asked for its own number and date when they were left out", async () => {
  const none = { supplier: "Brindlewick Timber", invoiceNumber: "", invoiceDate: "", dueDate: "", subtotal: "", taxAmount: "", total: "", currencyReference: "" };
  const own = { number: "DN-88120", date: "15/09/2026", total: "100.00" };
  const note = (over: object = {}, paperKind = "other"): Model => ({ reads: { ...invoice({ ...none, ...over }), paperKind }, own });
  const slip = await pdf(["DELIVERY NOTE", "Brindlewick Timber", "Delivery no.   DN-88120", "Delivered   15/09/2026", "Oak decking   2   100.00", "Value of goods   100.00"]);
  const { read, calls } = await setup({ first: note(), second: note() });
  expect(await read(slip)).toMatchObject({ fields: { invoiceNumber: "DN-88120", invoiceDate: "15/09/2026", total: "100.00" }, warnings: [], paper: { kind: "other" } });
  expect(calls.slice(0, 4)).toEqual(["first read", "first own", "second read", "second own"]);
  // What it did read is not asked for, and an invoice never is.
  for (const model of [note({ invoiceDate: "15/09/2026" }), note({}, "invoice"), note({}, "unsure")]) {
    const other = await setup({ first: model, second: model });
    await other.read(slip);
    expect(other.calls.filter((call) => call.endsWith("own"))).toEqual([]);
  }
});

it("two papers in one photo are said, whatever they are and whoever sees them", async () => {
  const sees = (papers: Model["papers"], paperKind = "receipt") => ({ reads: { ...invoice(), paperKind }, papers });
  const said = async (first: Model, second: Model, file = photo()) => (await setup({ first, second }).read(file)).warnings;
  for (const kind of ["receipt", "invoice"]) {
    expect(await said(sees(1, kind), sees(2, kind))).toEqual([{ field: "document", code: "several_invoices" }]);
    expect(await said(sees(3, kind), sees(1, kind))).toEqual([{ field: "document", code: "several_invoices" }]);
  }
  expect(await said(sees(1), sees("nonsense"))).toEqual([]);
});

it("the lines reach the app as the plain figures it keeps, and another currency as it is printed", async () => {
  const net = async (printed: string, currencyReference = "GBP") => {
    const model = { reads: invoice({ subtotal: "", taxAmount: "", total: printed, currencyReference }, [{ ...LINE, net: printed }]) };
    return (await setup({ first: model, second: model }).read(photo())).lines[0].net;
  };
  expect([await net("1,250.00"), await net("£140.00"), await net("-£1,250.50"), await net("516,00 €", "EUR")]).toEqual(["1250.00", "140.00", "-1250.50", "516,00 €"]);
});

it("a line of a pdf is settled by its own row: the description copied whole, and the quantity with a cell to itself", async () => {
  const doc = new PDFDocument({ autoFirstPage: false });
  const chunks: Buffer[] = [];
  doc.on("data", (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve) => doc.on("end", resolve));
  doc.addPage().fontSize(9);
  [...ROWS.slice(0, 4), "Oak decking 145   2   100.00", ...ROWS.slice(5)].forEach((row, i) => row.split("   ").forEach((cell, x) => doc.text(cell, 40 + x * 200, 50 + i * 16, { lineBreak: false })));
  doc.end();
  await done;
  const file: JobFile = { mimeType: "application/pdf", bytes: new Uint8Array(Buffer.concat(chunks)) };
  const reads = (description: string, quantity: number) => ({ reads: invoice({}, [{ ...LINE, description, quantity }]) });
  const s = setup({ first: reads("Oak decking", 145), second: reads("Oak decking 145", 2) });
  expect(await s.read(file)).toMatchObject({ lines: [{ description: "Oak decking 145", quantity: 2 }], warnings: [], crossCheck: { choices: [] } });
  expect(s.calls.filter((call) => call.endsWith("again"))).toEqual([]);
});

it("a total copied as the subtotal does not stand against a reader that saw none, whoever repeats it", async () => {
  const reads = (subtotal: string) => ({ reads: invoice({ subtotal, taxAmount: "", total: "100.00" }), again: () => "100.00" });
  for (const [first, second] of [["100.00", ""], ["", "100.00"]]) {
    const out = await setup({ first: reads(first), second: reads(second) }).read(photo());
    expect(out.warnings).toEqual([{ field: "subtotal", code: "readers_disagree" }]);
  }
  // Nor does it take away the tax the other one read (a till receipt: the tax is inside the total, and no subtotal).
  const till = await setup({ first: { reads: invoice({ subtotal: "", taxAmount: "4.76", total: "100.00" }) }, second: { reads: invoice({ subtotal: "100.00", taxAmount: "", total: "100.00" }) } }).read(photo());
  expect(till.fields.taxAmount).toBe("4.76");
  expect(till.crossCheck!.choices.map(({ field }) => field)).toEqual(["subtotal", "taxAmount"]);
  // A tax that is missing does not add up, so the one that was read is the one printed.
  const taxed = await setup({ first: { reads: invoice({ taxAmount: "" }) }, second: { reads: invoice() } }).read(photo());
  expect(taxed).toMatchObject({ fields: { taxAmount: "20.00" }, warnings: [] });
});

it("a value one of them read never goes in silence because the other saw none, and a currency nobody knows here is not dropped", async () => {
  // Neither saw the tax, so the subtotal that one read does not add up: it is printed all the same.
  const rows = (line: string) => [...ROWS.slice(0, 4), "Oak decking   2" + line, "Subtotal   £100.00", "GST   £5.00", "Total   £105.00"];
  const reads = (subtotal: string, net: string) => ({ reads: invoice({ subtotal, taxAmount: "", total: "105.00" }, [{ ...LINE, net }]), again: () => "" });
  for (const hybrid of [false, true])
    for (const net of ["105.00", ""])
      for (const file of [await pdf(rows(net && "   " + net)), photo()]) {
        const codex = () => reads("", net).reads;
        const out = await setup({ first: reads("100.00", net), second: reads("", net) }, { hybrid, codex }).read(file);
        if (file.mimeType === "image/jpeg") expect(out.crossCheck!.choices.map(({ field }) => field)).toContain("subtotal");
        else {
          // The text of the PDF prints both, and they add up: nobody has to be asked. A line with its tax inside is no doubt either, but it does not tie.
          expect(out).toMatchObject({ fields: { subtotal: "100.00", taxAmount: "£5.00" }, crossCheck: { choices: [] } });
          expect([out.warnings, out.checks!.sums]).toEqual([[], false]);
        }
      }
  // Nobody read either of them: the total ties with the line by itself, and it would have gone in without its tax.
  const none = await setup({ first: reads("", "105.00"), second: reads("", "105.00") }).read(await pdf(rows("   105.00")));
  expect(none).toMatchObject({ fields: { subtotal: "£100.00", taxAmount: "£5.00" }, warnings: [], checks: { sums: false } });
  const korun = [...ROWS.slice(0, 5), "Subtotal   CZK 100.00", "GST   CZK 20.00", "Total   CZK 120.00"];
  const says = (currencyReference: string) => ({ reads: invoice({ currencyReference }) });
  const read = async (first: string, second: string, printed: string[]) => {
    const { fields, warnings } = await setup({ first: says(first), second: says(second) }).read(await pdf(printed));
    return [fields.currencyReference, warnings.map(({ field }) => field)];
  };
  // Printed on the paper, it wins over pounds; over nothing at all it is asked.
  for (const other of ["CZK", "GBP"]) expect(await read("CZK", other, korun)).toEqual(["CZK", []]);
  expect(await read("CZK", "", korun)).toEqual(["CZK", ["currencyReference"]]);
  expect(await read("", "", korun)).toEqual([null, ["currencyReference"]]);
  expect(await read("$", "$", korun.map((row) => row.replace("CZK ", "$")))).toEqual(["$", ["currencyReference"]]);
});

it("each one read another invoice of the file: it is said, in local and in hybrid mode, and a date reaches the app as one", async () => {
  const other = invoice({ invoiceNumber: "INV-T-0078", invoiceDate: "12 Nov 2026", total: "240.00", subtotal: "200.00", taxAmount: "40.00" }, [{ ...LINE, net: "200.00" }]);
  for (const hybrid of [false, true]) {
    const s = setup({ first: { reads: invoice() }, second: { reads: other } }, { hybrid });
    expect((await s.read(photo())).warnings).toContainEqual({ field: "document", code: "several_invoices" });
    // One that is only read wrong does not add up, and is no other invoice.
    const wrong = setup({ first: { reads: invoice() }, second: { reads: invoice({ invoiceNumber: "INV-T-0078", total: "126.00" }) } }, { hybrid });
    expect((await wrong.read(photo())).warnings.filter(({ field }) => field === "document")).toEqual([]);
    const dated = setup({ first: { reads: invoice({ invoiceDate: "12 Nov 2026" }) }, second: { reads: invoice({ invoiceDate: "13 Nov 2026" }) } }, { hybrid, codex: () => null });
    const out = await dated.read(photo());
    if (!hybrid) expect(out.crossCheck!.choices).toEqual([{ field: "invoiceDate", values: [{ value: "2026-11-12", readers: [0] }, { value: "2026-11-13", readers: [1] }] }]);
    expect(out.fields.invoiceDate).toBe("2026-11-12");
  }
});

it("the currency is compared and delivered as a code, whatever was copied with it", async () => {
  const s = setup({ first: { reads: invoice({ currencyReference: "£120.00" }) }, second: { reads: invoice({ currencyReference: "Pounds" }) } });
  expect(await s.read(photo())).toMatchObject({ fields: { currencyReference: "GBP" }, warnings: [] });
  expect(["€ 5", "EUR", "$", "CAD 7", "120.00", "GST No 0015563", "GBP / EUR", "CZK", "R$ 9", "1200 zł", "¥", "not printed"].map(currencyCode)).toEqual([
    "EUR", "EUR", "$", "CAD", null, null, "GBP / EUR", "CZK", "BRL", "zł", "¥", null,
  ]);
});

it("both call a photo unpaid: what it says about a payment is copied once more before that stands", async () => {
  const reads = { ...invoice(), payment: "unpaid" };
  for (const [paymentNote, payment] of [["", "unpaid"], ["Paid by card", "unsure"]]) {
    const s = setup({ first: { reads }, second: { reads, paymentNote } });
    expect((await s.read(photo())).paper).toEqual({ kind: "invoice", payment });
    expect(s.calls).toEqual(["first read", "second read", "second payment"]);
  }
});

it("hybrid: what only one of them finds is hidden too, and the answer from outside is a third reading", async () => {
  const s = setup(
    {
      first: { reads: invoice({ invoiceNumber: "INV-T-0071" }), finds: [{ kind: "PERSONA", value: "Quorrin Vellacott" }] },
      second: { reads: invoice(), finds: [{ kind: "PERSONA", value: "Osmeric Thripp" }] },
    },
    { hybrid: true },
  );
  const out = await s.read(photo());
  // The photo is copied once, by the first.
  expect(s.calls).toEqual(["first copy", "first find", "first read", "second find", "second read"]);
  expect(s.questions).toHaveLength(1);
  expect(s.questions[0].prompt).not.toMatch(/quorrin|vellacott|osmeric|thripp/i);
  expect(out).toMatchObject({ fields: { invoiceNumber: "INV-T-0077" }, warnings: [], crossCheck: { readers: ["Model A", "Model B", "Codex"], choices: [] } });
  const [entry] = (await s.egress.listEgress()) as { id: string; packet: string }[];
  expect(s.steps.filter((step) => step.step === "find_private").map(({ by, hidden }) => [by, hidden])).toEqual([
    ["Model A", { PERSONA: 1 }], ["Model B", { PERSONA: 1 }], ["program", { PERSONA: 2 }],
  ]);
  expect(s.steps.find((step) => step.step === "send")).toMatchObject({ where: "external", ok: true, packets: [{ id: entry.id, sha256: sha256(entry.packet) }] });
  expect(JSON.stringify(s.steps)).not.toMatch(NOTHING_PRIVATE);
});

it("three read together change the model once and say the same as one alone, also in hybrid mode", async () => {
  const models = (): Record<ReaderRole, Model> => ({
    first: { reads: invoice({ invoiceNumber: "INV-T-0071" }), finds: [{ kind: "PERSONA", value: "Quorrin Vellacott" }] },
    second: { reads: invoice(), finds: [{ kind: "PERSONA", value: "Osmeric Thripp" }] },
  });
  for (const hybrid of [false, true]) {
    const files = [photo(), await pdf(), photo()];
    const alone: unknown[] = [];
    for (const file of files) alone.push(await setup(models(), { hybrid }).read(file));
    const s = setup(models(), { hybrid });
    const batch = createBatch(s.readers);
    const together = await Promise.all(
      files.map(async (file) => {
        const { readers, leave } = batch.join();
        return s.read(file, undefined, readers).finally(leave);
      }),
    );
    expect(together).toEqual(alone);
    // In local mode the photos are asked again to both; in hybrid mode the answer from outside settles it.
    expect(s.swaps()).toBe(hybrid ? 1 : 2);
    expect(s.questions).toHaveLength(hybrid ? 3 : 0);
    for (const { prompt } of s.questions) expect(prompt).not.toMatch(/quorrin|vellacott|osmeric|thripp/i);
  }
  // The other model on the card: the photos wait for the main one, and the three of them cost one change more, not three.
  const late = setup(models(), { hybrid: true, order: ["second", "first"] });
  const batch = createBatch(late.readers);
  await Promise.all([photo(), await pdf(), photo()].map((file) => ((member) => late.read(file, undefined, member.readers).finally(member.leave))(batch.join())));
  expect(late.calls[0]).toBe("second find");
  expect(late.swaps()).toBe(2);
});

it("hybrid: nothing leaves unless both looked for what is private", async () => {
  const s = setup({ first: { reads: invoice() }, second: { reads: invoice(), finds: new LlmError("invalid_answer") } }, { hybrid: true });
  expect((await s.read(await pdf())).crossCheck).toEqual({ readers: ["Model A", "Model B"], complete: true, choices: [] });
  const t = setup({ first: { reads: invoice() }, second: new LlmError("model_unavailable") }, { hybrid: true });
  expect((await t.read(await pdf())).crossCheck!.complete).toBe(false);
  for (const each of [s, t]) {
    expect(each.questions).toEqual([]);
    expect(await each.egress.listEgress()).toEqual([]);
    expect(each.steps).toContainEqual(expect.objectContaining({ step: "find_private", by: "program", ok: false, failure: "not_cleaned" }));
    expect(each.log.warn).toHaveBeenCalledWith("document_kept_local", { failure: "not_cleaned" });
  }
});

it("without one of the models the other's reading is delivered as always, and a cancelled job delivers nothing", async () => {
  for (const [first, second, name] of [
    [{ reads: invoice() }, new LlmError("model_unavailable"), "Model A"],
    [new LlmError("model_unavailable"), { reads: invoice() }, "Model B"],
  ] as [Model | Error, Model | Error, string][]) {
    const s = setup({ first, second });
    const out = await s.read(await pdf());
    expect(out).toMatchObject({ fields: { total: "120.00" }, warnings: [], crossCheck: { readers: [name], complete: false, choices: [] } });
    expect(s.steps).toContainEqual(expect.objectContaining({ step: "read", ok: false, failure: "model_unavailable" }));
  }
  const none = setup({ first: new LlmError("model_unavailable"), second: new LlmError("model_unavailable") });
  await expect(none.read(await pdf())).rejects.toMatchObject({ reason: "model_unavailable" });
  const stopped = new AbortController();
  stopped.abort();
  await expect(setup({ first: { reads: invoice() }, second: { reads: invoice() } }).read(await pdf(), stopped.signal)).rejects.toThrow();
});

it("the whole tax copied on every line is not each line's tax, and two names that only share a word are asked", async () => {
  const lines = [LINE, { ...LINE, description: "Brass screws", quantity: 1, net: "40.00" }];
  const totals = { subtotal: "140.00", taxAmount: "7.00", total: "147.00" };
  const taxed = lines.map((line) => ({ ...line, gst: "7.00" }));
  const s = setup({ first: { reads: invoice(totals, taxed) }, second: { reads: invoice(totals, lines) } });
  const out = await s.read(photo());
  expect(out.lines.map(({ gst }) => gst)).toEqual([null, null]);
  expect(out).toMatchObject({ warnings: [], crossCheck: { choices: [] } });
  expect(s.calls).toEqual(["first read", "second read"]);

  const all: Matcher = { name: "Small", match: async ({ fields }) => ({ same: fields.map((f) => f.field), lines: [] }) };
  const asked = async (supplier: string) =>
    (await setup({ first: { reads: invoice() }, second: { reads: invoice({ supplier }) } }, { matcher: all }).read(photo())).crossCheck!.choices.map(({ field }) => field);
  expect(await asked("Brindlewick Tiles")).toEqual(["supplier"]);
  expect(await asked("Brindlewick Timber (Jersey) Ltd")).toEqual([]);
});

it("on a blurred photo a model that changes its answer proves nothing: both values reach the person, without asking again", async () => {
  const small = createCanvas(760, 1000);
  small.getContext("2d").fillStyle = "#eee";
  small.getContext("2d").fillRect(0, 0, 760, 1000);
  const file: JobFile = { mimeType: "image/jpeg", bytes: new Uint8Array(small.toBuffer("image/jpeg", 60)) };
  // The text the first one copied for the way out says 12/11, the value of the second: it contradicts itself.
  const s = setup({ first: { reads: invoice({ invoiceDate: "13/11/2026" }), again: () => "12/11/2026" }, second: { reads: invoice(), again: () => "13/11/2026" } }, { hybrid: true });
  const out = await s.read(file);
  expect(s.calls.filter((call) => call.endsWith("again"))).toEqual([]);
  expect(s.swaps()).toBe(1);
  expect(out.crossCheck!.choices).toEqual([{ field: "invoiceDate", values: [{ value: "13/11/2026", readers: [0] }, { value: "12/11/2026", readers: [1, 2] }] }]);
  // A currency neither of them made out there is one more doubt, not a paper that prints none.
  const none = { reads: invoice({ currencyReference: "" }) };
  const unread = async (photograph: JobFile) => (await setup({ first: none, second: none }).read(photograph)).warnings.some(({ field }) => field === "currencyReference");
  expect([await unread(file), await unread(photo())]).toEqual([true, false]);
});
