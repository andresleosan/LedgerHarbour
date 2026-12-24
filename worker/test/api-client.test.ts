import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  ContractMismatchError,
  MAX_INPUT_BYTES,
  ServerError,
  createServerClient,
} from "../src/api-client.ts";
import { claimRequestSchema, invoiceReadingSchema, lineProposalOutputSchema, OPTIONAL_OUTPUT_FIELDS, READER_ACCEPTS_HEADER, READER_SUPPORTS_HEADER, statementReadingSchema } from "../src/contract.ts";

const TOKEN = "t".repeat(43);
const config = { serverUrl: "https://reader.example.ts.net", workerId: "reader-01" };
const json = (status: number, value: unknown) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
function fake(...answers: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = answers.shift();
    if (!next) throw new Error("no answer");
    if (next instanceof Error) throw next;
    return next;
  });
  return { impl: impl as unknown as typeof fetch, calls };
}
const job = {
  id: "job-1",
  kind: "invoice_read",
  attempt: 1,
  leaseMs: 120000,
  input: { mimeType: "application/pdf" },
};

const claimed = (accepts?: string, id = "job-1") =>
  new Response(JSON.stringify({ job: { ...job, id } }), {
    headers: { "Content-Type": "application/json", ...(accepts === undefined ? {} : { [READER_ACCEPTS_HEADER]: accepts }) },
  });
const proposal = { optionId: "c1", reason: "Invented.", ruleText: "", source: "local", externalPending: false };
const invoice = {
  fields: Object.fromEntries(Object.keys(invoiceReadingSchema.shape.fields.shape).map((key) => [key, null])),
  supplierGstNumber: null,
  lines: [],
  textLayer: true,
  warnings: [],
};
const checks = { evidence: true, secondReader: false, sums: true };
const paper = { kind: "invoice", payment: "unpaid" };
// The strict schemas of an app deployed before the optional fields existed.
const oldProposal = lineProposalOutputSchema.omit({ agreement: true });
const oldInvoice = invoiceReadingSchema.omit({ checks: true, paper: true, independentReading: true });
const oldStatement = statementReadingSchema.omit({ textEvidence: true, independentReading: true });
const statement = { bankName: "", accountNumber: "", periodStart: "", periodEnd: "", openingBalance: "", closingBalance: "", pages: [], warnings: [] };
const sent = (call: { init: RequestInit }) => (JSON.parse(String(call.init.body)) as { output: unknown }).output;

describe("optional output fields", () => {
  it("an app that announces nothing gets an output its strict schema accepts", async () => {
    expect(oldProposal.safeParse({ ...proposal, agreement: "table" }).success).toBe(false);
    expect(oldInvoice.safeParse({ ...invoice, checks }).success).toBe(false);
    expect(oldInvoice.safeParse({ ...invoice, paper }).success).toBe(false);
    expect(oldInvoice.safeParse({ ...invoice, independentReading: true }).success).toBe(false);
    expect(oldStatement.safeParse({ ...statement, textEvidence: true }).success).toBe(false);
    for (const [schema, output] of [
      [oldProposal, { ...proposal, agreement: "table" }],
      [oldInvoice, { ...invoice, checks, paper, independentReading: true }],
      [oldStatement, { ...statement, textEvidence: true }],
    ] as const) {
      const f = fake(claimed(), json(200, {}));
      const client = createServerClient(config, TOKEN, f.impl);
      await client.claim(["invoice_read"], 0);
      expect(await client.result("job-1", { ok: true, output })).toBe("ok");
      expect(schema.safeParse(sent(f.calls[1])).success).toBe(true);
    }
  });
  it("an app that announces them gets them, whatever else it announces", async () => {
    const f = fake(claimed(" Agreement , future_field,checks,Paper,independentReading, TEXTEVIDENCE, crossCheck"), json(200, {}));
    const client = createServerClient(config, TOKEN, f.impl);
    await client.claim(["invoice_read"], 0);
    const output = { ...proposal, agreement: "table", checks, paper, independentReading: false, textEvidence: false, crossCheck: { readers: ["A", "B"], complete: true, choices: [] } };
    await client.result("job-1", { ok: true, output });
    expect(sent(f.calls[1])).toEqual(output);
    // The caller's object is never changed.
    expect(Object.keys(output)).toEqual(expect.arrayContaining([...OPTIONAL_OUTPUT_FIELDS]));
  });
  it("a warning code the app does not announce is sent as one it knows, that also leaves the paper for the person", async () => {
    const warnings = [{ field: "total", code: "sum_mismatch" }, { field: "document", code: "several_invoices" }];
    for (const [announced, sentAs] of [[undefined, "readers_disagree"], ["checks", "readers_disagree"], ["checks,several_invoices", "several_invoices"]]) {
      const f = fake(claimed(announced), json(200, {}));
      const client = createServerClient(config, TOKEN, f.impl);
      await client.claim(["invoice_read"], 0);
      await client.result("job-1", { ok: true, output: { ...invoice, warnings } });
      expect(sent(f.calls[1])).toMatchObject({ warnings: [warnings[0], { field: "document", code: sentAs }] });
    }
  });
  it("only what was announced for that job travels, also on every retry", async () => {
    const sleep = async () => undefined;
    const f = fake(
      claimed("agreement"),
      claimed(undefined, "job-2"),
      json(500, {}),
      json(200, {}),
      json(503, {}), json(503, {}), json(503, {}), json(503, {}),
      json(200, {}),
    );
    const client = createServerClient(config, TOKEN, f.impl, { sleep });
    await client.claim(["invoice_read"], 0);
    await client.claim(["invoice_read"], 0);
    const output = { ...proposal, agreement: "table", checks };
    await client.result("job-2", { ok: true, output });
    expect(sent(f.calls[2])).toEqual(proposal);
    expect(sent(f.calls[3])).toEqual(proposal);
    // Gives up, and the loop calls again later: same body.
    await expect(client.result("job-1", { ok: true, output })).rejects.toBeInstanceOf(ServerError);
    await client.result("job-1", { ok: true, output });
    for (const call of f.calls.slice(4)) expect(sent(call)).toEqual({ ...proposal, agreement: "table" });
  });
  it("a failure and an output that is not an object travel as they are", async () => {
    const f = fake(json(200, {}), json(200, {}));
    const client = createServerClient(config, TOKEN, f.impl);
    await client.result("job-1", { ok: false, failure: "refused" });
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({ ok: false, failure: "refused" });
    await client.result("job-1", { ok: true, output: ["x"] });
    expect(sent(f.calls[1])).toEqual(["x"]);
  });
});

describe("privacy of a document", () => {
  it("every claim says in a header, and only there, that this reader takes it", async () => {
    const f = fake(json(200, { job: null }), json(200, { leaseMs: 120000 }));
    const client = createServerClient(config, TOKEN, f.impl);
    await client.claim(["invoice_read"], 0);
    await client.heartbeat("job-1");
    expect(new Headers(f.calls[0].init.headers).get(READER_SUPPORTS_HEADER)).toBe("document_privacy");
    // An older app refuses a body field it does not know.
    expect(claimRequestSchema.safeParse(JSON.parse(String(f.calls[0].init.body))).success).toBe(true);
    expect(new Headers(f.calls[1].init.headers).has(READER_SUPPORTS_HEADER)).toBe(false);
  });
  it.each(["invoice_read", "statement_read"] as const)("%s is taken with it, and without it from an older app", async (kind) => {
    const hybrid = { ...job, kind, input: { mimeType: "application/pdf", privacy: "hybrid", scope: "0123456789abcdef", privateNames: ["Invented Person"] } };
    const f = fake(json(200, { job: hybrid }), json(200, { job: { ...job, kind } }));
    const client = createServerClient(config, TOKEN, f.impl);
    expect(await client.claim([kind], 0)).toEqual(hybrid);
    expect((await client.claim([kind], 0))?.input).toEqual({ mimeType: "application/pdf" });
  });
});

describe("what is downloaded and what is delivered", () => {
  const bytes = new TextEncoder().encode("%PDF-1.7 synthetic");
  const sha = createHash("sha256").update(bytes).digest("hex");
  const sent = (body: BodyInit = bytes, sha256: string | null = sha) =>
    new Response(body, { headers: { "Content-Type": "application/pdf", ...(sha256 ? { "X-Content-SHA256": sha256 } : {}) } });
  const sleeping = () => vi.fn(async (ms: number) => void ms);

  it("a cut or an altered file is asked for again within the same attempt", async () => {
    const sleep = sleeping();
    const f = fake(new TypeError("net"), json(503, {}), sent("%PDF-1.7 synthetiX"), sent());
    const client = createServerClient(config, TOKEN, f.impl, { sleep, random: () => 0.5 });
    expect(Array.from((await client.input("job-1")).bytes)).toEqual(Array.from(bytes));
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1250, 2500, 5000]);
    const altered = createServerClient(config, TOKEN, fake(...Array.from({ length: 4 }, () => sent("other"))).impl, { sleep });
    await expect(altered.input("job-1")).rejects.toMatchObject({ status: 502 });
  });
  it("what the app answers for good is not asked again, nor a lost job, nor past the time of the lease", async () => {
    for (const status of [404, 409, 413, 422]) {
      const f = fake(json(status, {}));
      await expect(createServerClient(config, TOKEN, f.impl, { sleep: sleeping() }).input("job-1")).rejects.toMatchObject({ status });
      expect(f.calls).toHaveLength(1);
    }
    let clock = 0;
    const slow = fake(new TypeError("net"), new TypeError("net"), new TypeError("net"), sent());
    const client = createServerClient(config, TOKEN, slow.impl, { sleep: async () => void (clock += 40_000), now: () => clock });
    await expect(client.input("job-1")).rejects.toThrow("net");
    expect(slow.calls).toHaveLength(3);
    const gone = new AbortController();
    const cut = fake(new TypeError("net"), sent());
    const given = createServerClient(config, TOKEN, cut.impl, { sleep: async () => gone.abort(new Error("lease lost")) });
    await expect(given.input("job-1", gone.signal)).rejects.toThrow("lease lost");
    expect(cut.calls).toHaveLength(1);
  });
  it("the reading says which file it read; a failure, a proposal or an app without fingerprints work as before", async () => {
    const f = fake(sent(bytes, null), json(500, {}), json(200, {}), json(200, {}));
    const client = createServerClient(config, TOKEN, f.impl, { sleep: sleeping() });
    await client.input("job-1");
    await client.result("job-1", { ok: true, output: {} });
    const header = (i: number) => new Headers(f.calls[i].init.headers).get("x-input-sha256");
    expect([header(1), header(2)]).toEqual([sha, sha]);
    await client.result("job-2", { ok: true, output: {} });
    expect(header(3)).toBeNull();
  });
});

describe("server client", () => {
  it("sends the bearer token and the worker id, and refuses redirects", async () => {
    const f = fake(json(200, { job }));
    const client = createServerClient(config, TOKEN, f.impl);
    expect(await client.claim(["invoice_read"], 25000)).toEqual(job);
    const { url, init } = f.calls[0];
    expect(url).toBe("https://reader.example.ts.net/api/worker/v1/claim");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(headers["X-Worker-Id"]).toBe("reader-01");
    expect(init.redirect).toBe("error");
    expect(JSON.parse(String(init.body))).toEqual({
      contractVersion: 1,
      workerId: "reader-01",
      kinds: ["invoice_read"],
      waitMs: 25000,
    });
  });
  it("accepts https or plain http only on this machine", () => {
    for (const serverUrl of [
      "http://reader.example.ts.net",
      "http://127.0.0.1.example.org",
      "ftp://127.0.0.1",
      "https://reader.example.ts.net/path",
    ])
      expect(() => createServerClient({ ...config, serverUrl }, TOKEN)).toThrow();
    for (const serverUrl of ["http://127.0.0.1:3000", "http://localhost:3000"])
      expect(() =>
        createServerClient({ ...config, serverUrl }, TOKEN),
      ).not.toThrow();
  });
  it("never puts the token in an error", async () => {
    const f = fake(json(500, { error: "x" }));
    const client = createServerClient(config, TOKEN, f.impl);
    const error = await client.claim(["invoice_read"], 0).catch((e) => e);
    expect(error).toBeInstanceOf(ServerError);
    expect(String(error.message)).not.toContain(TOKEN);
  });
  it("a 426 raises ContractMismatchError", async () => {
    const f = fake(new Response(null, { status: 426 }));
    const client = createServerClient(config, TOKEN, f.impl);
    await expect(client.claim(["line_proposal"], 0)).rejects.toBeInstanceOf(
      ContractMismatchError,
    );
  });
  it("ping checks the contract version", async () => {
    const ok = createServerClient(config, TOKEN, fake(json(200, { contractVersion: 1 })).impl);
    await expect(ok.ping()).resolves.toBeUndefined();
    const old = createServerClient(config, TOKEN, fake(json(200, { contractVersion: 2 })).impl);
    await expect(old.ping()).rejects.toBeInstanceOf(ContractMismatchError);
  });
  it("a claim answer outside the contract is refused", async () => {
    const f = fake(json(200, { job: { ...job, kind: "shell" } }));
    const client = createServerClient(config, TOKEN, f.impl);
    await expect(client.claim(["invoice_read"], 0)).rejects.toMatchObject({
      status: 502,
    });
  });
  it("returns the input bytes and type", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.7 synthetic");
    const f = fake(
      new Response(bytes, { headers: { "Content-Type": "application/pdf" } }),
    );
    const client = createServerClient(config, TOKEN, f.impl);
    const file = await client.input("job/1");
    expect(f.calls[0].url).toBe(
      "https://reader.example.ts.net/api/worker/v1/jobs/job%2F1/input",
    );
    expect(file.mimeType).toBe("application/pdf");
    expect(Array.from(file.bytes)).toEqual(Array.from(bytes));
  });
  it("an input over 10 MB is refused", async () => {
    const big = new Uint8Array(MAX_INPUT_BYTES + 1);
    const client = createServerClient(
      config,
      TOKEN,
      fake(new Response(big, { headers: { "Content-Type": "image/jpeg" } })).impl,
    );
    await expect(client.input("job-1")).rejects.toMatchObject({ status: 413 });
    const declared = createServerClient(
      config,
      TOKEN,
      fake(
        new Response("x", {
          headers: {
            "Content-Type": "image/jpeg",
            "Content-Length": String(MAX_INPUT_BYTES + 1),
          },
        }),
      ).impl,
    );
    await expect(declared.input("job-1")).rejects.toMatchObject({ status: 413 });
  });
  it("an input of another type is refused", async () => {
    const client = createServerClient(
      config,
      TOKEN,
      fake(new Response("x", { headers: { "Content-Type": "text/html" } })).impl,
    );
    await expect(client.input("job-1")).rejects.toMatchObject({ status: 502 });
  });
  it("a heartbeat for a lost lease answers false and sends the page", async () => {
    const f = fake(json(200, { leaseMs: 120000 }), json(409, { error: "LEASE_LOST" }));
    const client = createServerClient(config, TOKEN, f.impl);
    expect(await client.heartbeat("job-1", { page: 2, pages: 5 })).toBe(true);
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({
      progress: { page: 2, pages: 5 },
    });
    expect(await client.heartbeat("job-1")).toBe(false);
  });
  it("a result the app could not save is delivered again", async () => {
    const sleep = vi.fn(async (ms: number) => void ms);
    const f = fake(json(500, {}), json(500, {}), json(200, {}));
    const client = createServerClient(config, TOKEN, f.impl, { sleep });
    expect(await client.result("job-1", { ok: false, failure: "refused" })).toBe("ok");
    expect(f.calls).toHaveLength(3);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000]);
  });
  it("gives up after three retries", async () => {
    const sleep = vi.fn(async (ms: number) => void ms);
    const f = fake(new TypeError("net"), json(503, {}), json(503, {}), json(503, {}));
    const client = createServerClient(config, TOKEN, f.impl, { sleep });
    await expect(
      client.result("job-1", { ok: false, failure: "internal" }),
    ).rejects.toMatchObject({ status: 503 });
    expect(f.calls).toHaveLength(4);
    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual([1000, 2000, 4000]);
  });
  it("maps 409 and 422 on a result", async () => {
    const f = fake(json(409, {}), json(422, {}));
    const client = createServerClient(config, TOKEN, f.impl);
    expect(await client.result("job-1", { ok: true, output: {} })).toBe("lease_lost");
    expect(await client.result("job-1", { ok: true, output: {} })).toBe("invalid_output");
  });
  it("a result too large is not sent again: the job is told it failed, once", async () => {
    const sleep = vi.fn(async (ms: number) => void ms);
    const f = fake(json(413, {}), json(200, {}));
    const client = createServerClient(config, TOKEN, f.impl, { sleep });
    expect(await client.result("job-1", { ok: true, output: {} })).toBe("invalid_output");
    expect(f.calls).toHaveLength(2);
    expect(JSON.parse(String(f.calls[1].init.body))).toEqual({ ok: false, failure: "invalid_answer" });
    expect(sleep).not.toHaveBeenCalled();
  });
});
