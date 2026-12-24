import { appendFile, mkdtemp, readdir, readFile, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { WorkerJobKind } from "../src/contract.ts";
import { dpapiProtector, saveDraft, type Protector } from "../src/drafts.ts";
import {
  createHistoryStore,
  DEFAULT_HISTORY_RETENTION_MS,
  HISTORY_EXTENSION,
  HISTORY_HIDDEN_FILE,
  HISTORY_KEY_FILE,
  HistoryKeyError,
  summarize,
  type HistoryOptions,
} from "../src/panel/history.ts";
import type { HistoryDetail } from "../src/panel/types.ts";

let root: string;
let dir: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lh-history-"));
  dir = join(root, "historial");
});
afterEach(async () => {
  // Windows holds a just-deleted file for a moment (antivirus): retry.
  await rm(root, { recursive: true, force: true, maxRetries: 10 });
});

/** Fake DPAPI: XOR with the key of a "user"; counts its calls. */
function fakeProtector(user = 7) {
  const flip = (data: Buffer) => Buffer.from(data.map((b) => b ^ user));
  const calls = { protect: 0, unprotect: 0 };
  const protector: Protector = {
    async protect(plain) {
      calls.protect++;
      await new Promise((done) => setTimeout(done, 5));
      return Buffer.concat([Buffer.from([user]), flip(plain)]);
    },
    async unprotect(sealed) {
      calls.unprotect++;
      if (sealed[0] !== user) throw new Error("Key not valid for use in specified state");
      return flip(sealed.subarray(1));
    },
  };
  return { protector, calls };
}

const NOW = "2026-06-01T12:00:00.000Z";
const at = (iso: string) => () => new Date(iso);
const store = (options: Partial<HistoryOptions> = {}) =>
  createHistoryStore({ dir, protector: fakeProtector().protector, now: at(NOW), ...options });

const invoice = (over: Record<string, unknown> = {}, lines = 2) => ({
  fields: {
    supplier: "PRIVÁTE Ltd",
    invoiceNumber: "INV-0042",
    invoiceDate: "2026-05-01",
    dueDate: null,
    subtotal: "730.45",
    taxAmount: "146.09",
    total: "876.54",
    currencyReference: "GBP",
    ...over,
  },
  supplierGstNumber: null,
  lines: Array.from({ length: lines }, () => ({ description: "Paper", quantity: 1, net: "1.00", gst: null })),
  textLayer: true,
  warnings: [{ field: "total", code: "sum_mismatch" }],
});
const statement = (over: Record<string, unknown> = {}) => {
  const line = { date: "01/05", description: "x", amount: "1.00", balance: "2.00" };
  const page = { openingBalance: "", closingBalance: "" };
  return {
    bankName: "Big Bank",
    accountNumber: "12",
    periodStart: "1 May 2026",
    periodEnd: "31 May 2026",
    openingBalance: "0.00",
    closingBalance: "£1,200.10",
    pages: [
      { page: 1, ...page, lines: [line, line] },
      { page: 2, ...page, lines: [line] },
    ],
    warnings: [{ page: 1, line: null, code: "balance_mismatch" }],
    ...over,
  };
};
const proposalInput = (description = "CARD  Tesco 123", amountPence = -123456) => ({
  line: { date: "2026-05-02", description, amountPence },
  ownerText: "",
  options: [{ id: "a", kind: "category", label: "Office" }],
  locale: "es",
  privacy: "local",
});
const proposalOutput = { optionId: "a", reason: "Because", ruleText: "", source: "local", externalPending: false };

type NewRecord = Omit<HistoryDetail, "id" | "summary">;
const record = (over: Partial<NewRecord> = {}): NewRecord => ({
  jobId: "job-1",
  kind: "invoice_read",
  attempt: 1,
  startedAt: "2026-05-31T10:00:00.000Z",
  finishedAt: "2026-05-31T10:00:09.000Z",
  ms: 9000,
  result: "ok",
  failure: null,
  model: "Qwen VL",
  input: null,
  output: invoice(),
  ...over,
});
/** Finished `minute` minutes past 10. */
const minute = (n: number, over: Partial<NewRecord> = {}) =>
  record({ jobId: `job-${n}`, finishedAt: new Date(Date.parse("2026-05-31T10:00:00Z") + n * 60000).toISOString(), ...over });
const recordFiles = async () => (await readdir(dir)).filter((name) => name.endsWith(HISTORY_EXTENSION));

describe("summarize", () => {
  it("invoice: supplier, number, total with currency, lines and warnings", () => {
    expect(summarize("invoice_read", null, invoice())).toEqual({
      title: "PRIVÁTE Ltd · INV-0042", amount: "876.54 GBP", rows: 2, pages: null, warnings: 1,
    });
    expect(summarize("invoice_read", null, invoice({ total: "£876.54" }))?.amount).toBe("£876.54");
    expect(summarize("invoice_read", null, invoice({ currencyReference: null }))?.amount).toBe("876.54");
    expect(summarize("invoice_read", null, invoice({ supplier: " ", total: null }))).toMatchObject({
      title: "Factura sin proveedor · INV-0042", amount: null,
    });
    expect(summarize("invoice_read", null, invoice({ supplier: null, invoiceNumber: null }))?.title).toBe("Factura sin proveedor");
  });

  it("statement: bank, period, closing balance, lines of every page", () => {
    expect(summarize("statement_read", null, statement())).toEqual({
      title: "Big Bank · 1 May 2026 – 31 May 2026", amount: "£1,200.10", rows: 3, pages: 2, warnings: 1,
    });
    expect(summarize("statement_read", null, statement({ bankName: "", periodStart: "", closingBalance: "", pages: [] }))).toEqual({
      title: "Extracto sin banco · hasta 31 May 2026", amount: null, rows: 0, pages: 0, warnings: 1,
    });
    expect(summarize("statement_read", null, statement({ bankName: "", periodStart: "", periodEnd: "" }))?.title).toBe("Extracto sin banco");
  });

  it("proposal: description and pounds from pence", () => {
    expect(summarize("line_proposal", proposalInput(), proposalOutput)).toEqual({
      title: "CARD Tesco 123", amount: "-£1,234.56", rows: null, pages: null, warnings: 0,
    });
    expect(summarize("line_proposal", proposalInput("", 5), proposalOutput)).toMatchObject({
      title: "Movimiento sin descripción", amount: "£0.05",
    });
  });

  it("is null for anything outside the contract", () => {
    for (const kind of ["invoice_read", "statement_read", "line_proposal"] as WorkerJobKind[])
      for (const bad of [null, undefined, 3, {}, { fields: {} }])
        expect(summarize(kind, proposalInput(), bad)).toBeNull();
    expect(summarize("line_proposal", null, proposalOutput)).toBeNull();
  });
});

describe("records", () => {
  it("round trip, also from another store that has to open the key", async () => {
    const { protector, calls } = fakeProtector();
    const first = store({ protector });
    expect(await first.list({})).toEqual({ entries: [], next: null, total: 0, today: { total: 0, problems: 0 } });
    expect(calls.protect).toBe(0);
    await first.add(record());
    await first.add(minute(5, { kind: "line_proposal", input: proposalInput(), output: proposalOutput }));
    await first.add(minute(9, { result: "failed", failure: "unreadable", output: null }));
    for (const reader of [first, store({ protector })]) {
      const page = await reader.list({});
      expect(page.total).toBe(3);
      expect(page.entries.map((e) => e.summary?.title ?? null)).toEqual([null, "CARD Tesco 123", "PRIVÁTE Ltd · INV-0042"]);
      expect(page.entries[0]).not.toHaveProperty("output");
      expect(await reader.get(page.entries[2].id)).toEqual({ ...page.entries[2], ...record() });
      expect(await reader.get(page.entries[1].id)).toMatchObject({ input: proposalInput(), output: proposalOutput });
      expect(await reader.get(page.entries[0].id)).toMatchObject({ failure: "unreadable", output: null, summary: null });
    }
    // DPAPI is slow: once to make the key, once in the second store.
    expect(calls).toEqual({ protect: 1, unprotect: 1 });
  });

  it("an output outside the contract is kept, without a summary", async () => {
    const history = store();
    await history.add(record({ output: { odd: true } }));
    const [entry] = (await history.list({})).entries;
    expect(entry.summary).toBeNull();
    expect((await history.get(entry.id))?.output).toEqual({ odd: true });
  });

  it("a summary longer than the first read of the file is still found", async () => {
    await store().add(record({ model: "m".repeat(9000) }));
    expect((await store().list({})).entries[0].model).toHaveLength(9000);
  });

  it("writes no content in clear, not even in file names", async () => {
    const history = store();
    await history.add(record());
    await history.remove((await history.list({})).entries[0].id);
    await history.add(record({ kind: "line_proposal", input: proposalInput(), output: proposalOutput }));
    await history.add(record());
    const names = await readdir(dir);
    expect(names).toHaveLength(4);
    for (const name of names) {
      const bytes = await readFile(join(dir, name));
      for (const secret of ["PRIV", "INV-0042", "876.54", "Tesco", "123456", "1,234.56", "Because", "Qwen", "job-1"]) {
        expect(bytes.includes(Buffer.from(secret, "utf8"))).toBe(false);
        expect(bytes.includes(Buffer.from(secret, "utf16le"))).toBe(false);
        expect(bytes.includes(Buffer.from(secret).toString("base64").replace(/=+$/, "").slice(0, -1))).toBe(false);
        expect(name).not.toContain(secret);
      }
    }
  });

  it("skips damaged, truncated and swapped records and leaves them on disk", async () => {
    const history = store();
    for (let n = 0; n < 6; n++) await history.add(minute(n));
    const { entries } = await history.list({});
    const path = (n: number) => join(dir, entries[n].id + HISTORY_EXTENSION);
    const flip = async (file: string, offset: number) => {
      const bytes = await readFile(file);
      bytes[offset < 0 ? bytes.length + offset : offset] ^= 1;
      await writeFile(file, bytes);
    };
    await flip(path(0), 60);
    await writeFile(path(1), (await readFile(path(1))).subarray(0, -5));
    await writeFile(path(2), "");
    // A good record under the name of another one.
    await writeFile(path(3), await readFile(path(5)));
    // Only the content is damaged: seen when it is opened.
    await flip(path(4), -1);
    const other = store();
    expect((await other.list({})).entries.map((e) => e.id)).toEqual([entries[4].id, entries[5].id]);
    expect(await other.get(entries[4].id)).toBeNull();
    expect((await other.list({})).entries.map((e) => e.id)).toEqual([entries[5].id]);
    expect(await other.purge()).toBe(0);
    expect(await recordFiles()).toHaveLength(6);
    await other.add(minute(20));
    expect((await other.list({})).total).toBe(2);
    expect(await other.clear()).toBe(2);
    expect(await recordFiles()).toEqual([]);
  });

  it("only ids it knows are looked up", async () => {
    const history = store();
    await history.add(record());
    for (const id of ["", "nope", "../historial/x", "..\\x"]) {
      expect(await history.get(id)).toBeNull();
      expect(await history.remove(id)).toBe(false);
    }
  });

  it("removes one or all, also for another store that had them in memory", async () => {
    const one = store();
    const two = store();
    for (let n = 0; n < 3; n++) await one.add(minute(n));
    const { entries } = await two.list({});
    expect(await one.remove(entries[1].id)).toBe(true);
    expect(await one.remove(entries[1].id)).toBe(false);
    expect((await two.list({})).entries.map((e) => e.jobId)).toEqual(["job-2", "job-0"]);
    expect(await two.clear()).toBe(2);
    expect((await one.list({})).total).toBe(0);
    expect(await one.clear()).toBe(0);
  });
});

describe("key", () => {
  const snapshot = async () =>
    Object.fromEntries(await Promise.all((await readdir(dir)).map(async (n) => [n, (await readFile(join(dir, n))).toString("hex")])));
  async function rejectsEverything(history: ReturnType<typeof store>, reason: string) {
    const before = await snapshot();
    for (const call of [
      () => history.list({}), () => history.add(record()), () => history.get("x"),
      () => history.remove("x"), () => history.clear(), () => history.purge(),
    ]) {
      const error = await call().then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(HistoryKeyError);
      expect(error).toMatchObject({ reason });
    }
    expect(await snapshot()).toEqual(before);
  }

  it("another user, a damaged key file or a lost one: clear error, files untouched", async () => {
    await store().add(record());
    const other = fakeProtector(9);
    await rejectsEverything(store({ protector: other.protector }), "unusable");
    // Not one PowerShell per call.
    expect(other.calls.unprotect).toBe(1);
    const path = join(dir, HISTORY_KEY_FILE);
    const good = await readFile(path);
    const history = store();
    await writeFile(path, good.subarray(0, 40));
    await rejectsEverything(history, "unusable");
    await rm(path);
    await rejectsEverything(history, "missing");
    await writeFile(path, good);
    expect((await history.list({})).total).toBe(1);
  });

  it("a store with the key open does not write once its file is gone", async () => {
    const history = store();
    await history.add(record());
    await rename(join(dir, HISTORY_KEY_FILE), join(root, "away"));
    await expect(history.add(record())).rejects.toMatchObject({ reason: "missing" });
    expect(await recordFiles()).toHaveLength(1);
  });

  it("a sealed draft is not taken for the key", async () => {
    const { protector } = fakeProtector();
    await store({ protector }).add(record());
    const draft = JSON.parse(await readFile(await saveDraft(root, { key: "x" }, { protector }), "utf8"));
    await writeFile(join(dir, HISTORY_KEY_FILE), JSON.stringify({ format: "lh-history-key", version: 1, sealed: draft.sealed }));
    await expect(store({ protector }).list({})).rejects.toMatchObject({ reason: "unusable" });
  });

  it("without DPAPI nothing is written", async () => {
    const history = store({ protector: dpapiProtector("linux") });
    await expect(history.add(record())).rejects.toMatchObject({ reason: "unavailable" });
    await expect(readdir(dir)).rejects.toThrow();
  });

  it("first calls at the same time, in one store and in several, share one key", async () => {
    const { protector, calls } = fakeProtector();
    const one = store({ protector });
    await Promise.all(Array.from({ length: 8 }, (_, n) => one.add(minute(n))));
    expect(calls.protect).toBe(1);
    await rm(dir, { recursive: true, maxRetries: 10 });
    const stores = Array.from({ length: 6 }, () => store({ protector }));
    await Promise.all(stores.flatMap((s, n) => [s.add(minute(n)), s.add(minute(n + 10)), s.list({})]));
    expect((await store({ protector }).list({})).total).toBe(12);
    expect((await readdir(dir)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it.runIf(process.platform === "win32")(
    "real DPAPI round trip on Windows",
    async () => {
      await store({ protector: dpapiProtector() }).add(record());
      const reader = store({ protector: dpapiProtector() });
      const [entry] = (await reader.list({})).entries;
      expect((await reader.get(entry.id))?.output).toEqual(invoice());
    },
    30000,
  );
});

describe("list", () => {
  it("pages from newest to oldest without gaps or repeats", async () => {
    const history = store();
    // Out of order, and two that finished in the same millisecond.
    for (const n of [3, 0, 4, 1, 2, 5]) await history.add(minute(n));
    await history.add(minute(3, { jobId: "job-3b" }));
    const seen: string[] = [];
    let before: string | undefined;
    for (let guard = 0; guard < 10; guard++) {
      const page = await history.list({ limit: 2, before });
      expect(page.total).toBe(7);
      seen.push(...page.entries.map((e) => e.jobId));
      if (page.next === null) break;
      before = page.next;
    }
    expect(seen).toHaveLength(7);
    expect(seen.map((id) => id.slice(0, 5))).toEqual(["job-5", "job-4", "job-3", "job-3", "job-2", "job-1", "job-0"]);
    expect(new Set(seen).size).toBe(7);
    expect((await history.list({ limit: 7 })).next).toBeNull();
    expect((await history.list({ limit: 0 })).entries).toHaveLength(1);
    expect((await history.list({ limit: NaN })).entries).toHaveLength(7);
  });

  it("an unknown cursor gives an empty page; one just removed still works", async () => {
    const history = store();
    for (let n = 0; n < 4; n++) await history.add(minute(n));
    expect(await history.list({ before: "nope" })).toMatchObject({ entries: [], next: null, total: 4 });
    const { next } = await history.list({ limit: 2 });
    await history.remove(next!);
    expect((await history.list({ before: next! })).entries.map((e) => e.jobId)).toEqual(["job-1", "job-0"]);
  });

  it("filters by kind and result, and searches without case or accents", async () => {
    const history = store();
    await history.add(minute(1));
    await history.add(minute(2, { output: invoice({ supplier: "Peña & Søn", total: "10.00" }), model: "Gemma" }));
    await history.add(minute(3, { kind: "statement_read", output: statement() }));
    await history.add(minute(4, { result: "not_delivered" }));
    const jobs = async (query: Parameters<typeof history.list>[0]) => {
      const page = await history.list(query);
      expect(page.total).toBe(page.entries.length);
      return page.entries.map((e) => e.jobId);
    };
    expect(await jobs({ kind: "statement_read" })).toEqual(["job-3"]);
    expect(await jobs({ result: "not_delivered" })).toEqual(["job-4"]);
    expect(await jobs({ text: "pena" })).toEqual(["job-2"]);
    expect(await jobs({ text: "PRÍVATE" })).toEqual(["job-4", "job-1"]);
    expect(await jobs({ text: "876.54", kind: "invoice_read", result: "ok" })).toEqual(["job-1"]);
    expect(await jobs({ text: "gemma" })).toEqual(["job-2"]);
    expect(await jobs({ text: "  " })).toHaveLength(4);
    expect(await jobs({ text: "nothing" })).toEqual([]);
    const page = await history.list({ kind: "invoice_read", limit: 1 });
    expect(page).toMatchObject({ total: 3, entries: [{ jobId: "job-4" }] });
  });
});

it("a job that went well in another attempt is no longer a problem, and today counts jobs", async () => {
  const history = store();
  const today = (n: number, over: Partial<NewRecord> = {}) => minute(n, { finishedAt: new Date(Date.parse(NOW) - n * 60000).toISOString(), ...over });
  const bad = { result: "failed", failure: "internal", output: null } as const;
  await history.add(today(9, { jobId: "again", ...bad }));
  await history.add(today(8, { jobId: "again", attempt: 2 }));
  await history.add(today(7, { jobId: "lost", ...bad }));
  await history.add(today(6, { jobId: "lost", attempt: 2, result: "not_delivered" }));
  await history.add(minute(-1500, { jobId: "before", ...bad }));
  const all = await history.list({});
  expect(all.entries.map((e) => [e.jobId, e.attempt, e.solved])).toEqual([["lost", 2, undefined], ["lost", 1, undefined], ["again", 2, undefined], ["again", 1, true], ["before", 1, undefined]]);
  expect(all.today).toEqual({ total: 2, problems: 1 });
  expect((await history.get(all.entries[3]!.id))?.solved).toBe(true);
  const problems = await history.list({ result: "problems" });
  expect(problems.entries.map((e) => e.jobId)).toEqual(["lost", "lost", "before"]);
  expect(problems.today).toEqual(all.today);
});

it("retention: old records are not listed and purge deletes them, damaged ones by file date", async () => {
  expect(DEFAULT_HISTORY_RETENTION_MS).toBe(90 * 86400000);
  const history = store();
  await history.add(record({ jobId: "old", finishedAt: "2026-03-01T00:00:00.000Z" }));
  await history.add(record({ jobId: "fresh", finishedAt: "2026-03-10T00:00:00.000Z" }));
  await writeFile(join(dir, "broken" + HISTORY_EXTENSION), "junk");
  await writeFile(join(dir, "left.tmp"), "junk");
  const past = new Date("2026-01-01");
  await utimes(join(dir, "broken" + HISTORY_EXTENSION), past, past);
  await utimes(join(dir, "left.tmp"), past, past);
  expect((await history.list({})).entries.map((e) => e.jobId)).toEqual(["fresh"]);
  expect(await history.purge()).toBe(2);
  expect(await history.purge()).toBe(0);
  expect(await recordFiles()).toHaveLength(1);
  expect(await readdir(dir)).not.toContain("left.tmp");
  expect((await history.list({})).total).toBe(1);
});

describe("registro.log", () => {
  let logFile: string;
  beforeEach(() => {
    logFile = join(root, "registro.log");
  });
  const line = (time: string, event: string, fields: object = {}) =>
    JSON.stringify({ time: `2026-05-30T${time}.000Z`, level: "info", event, ...fields }) + "\n";
  const job = (jobId: string, attempt = 1, kind = "invoice_read") => ({ jobId, kind, attempt });

  async function sample() {
    await writeFile(
      logFile + ".1",
      line("07:00:09", "job_done", { ...job("cut"), ms: 9000, status: "ok" }) + line("08:00:00", "job_started", job("a")),
    );
    await writeFile(
      logFile,
      line("08:00:05", "job_done", { ...job("a"), ms: 5000, status: "ok" }) +
        line("08:10:00", "model_ready", { ms: 3 }) +
        "{\"time\":\"2026-05-30T08:1\n\n[]\nnull \"event\":\"job_done\"\n" +
        line("08:11:00", "job_done", { jobId: "no-kind", attempt: 1, status: "ok" }) +
        line("08:12:00", "job_done", { ...job("odd"), status: "weird" }) +
        // A statement with an invoice read between its pages.
        line("09:00:00", "job_started", job("b", 1, "statement_read")) +
        line("09:01:00", "job_started", job("c")) +
        line("09:01:03", "job_failed", { jobId: "c", kind: "invoice_read", failure: "unreadable" }) +
        line("09:01:04", "job_done", { ...job("c"), ms: 4000, status: "unreadable" }) +
        line("09:02:00", "lease_lost", { jobId: "b", kind: "statement_read" }) +
        line("09:03:00", "job_started", job("b", 2, "statement_read")) +
        line("09:05:00", "output_rejected", { ...job("b", 2, "statement_read"), ms: 120000, status: "ok" }) +
        // Its failure never reached the app.
        line("10:00:00", "job_started", job("d")) +
        line("10:00:02", "job_failed", { jobId: "d", kind: "invoice_read", failure: "cut_off" }) +
        line("11:00:00", "job_started", job("running")),
    );
  }

  it("lists past jobs, without content, with ids that do not change", async () => {
    await sample();
    const page = await store({ logFile }).list({});
    expect(page.entries.map((e) => [e.jobId, e.attempt, e.kind, e.result, e.failure, e.ms])).toEqual([
      ["d", 1, "invoice_read", "not_delivered", "cut_off", 2000],
      ["b", 2, "statement_read", "not_delivered", null, 120000],
      ["b", 1, "statement_read", "not_delivered", null, 120000],
      ["c", 1, "invoice_read", "failed", "unreadable", 4000],
      ["a", 1, "invoice_read", "ok", null, 5000],
      ["cut", 1, "invoice_read", "ok", null, 9000],
    ]);
    expect(page.entries.every((e) => e.summary === null && e.model === "")).toBe(true);
    expect(page.entries[5].startedAt).toBe("2026-05-30T07:00:00.000Z");
    const again = store({ logFile });
    expect(await again.list({})).toEqual(page);
    expect(await again.get(page.entries[0].id)).toEqual({ ...page.entries[0], input: null, output: null });
    // Reading the log alone needs no key and writes nothing.
    await expect(readdir(dir)).rejects.toThrow();
    await expect(store({ logFile: join(root, "none.log") }).list({})).resolves.toMatchObject({ total: 0 });
  });

  it("a failure still being delivered is not listed yet; new lines are picked up", async () => {
    await writeFile(logFile, line("10:00:00", "job_started", job("d")) + line("10:00:02", "job_failed", { ...job("d"), failure: "cut_off" }));
    const history = store({ logFile, now: at("2026-05-30T10:00:10Z") });
    expect((await history.list({})).total).toBe(0);
    await appendFile(logFile, line("10:00:09", "job_done", { ...job("d"), ms: 9000, status: "cut_off" }));
    expect((await history.list({})).entries).toMatchObject([{ jobId: "d", result: "failed", failure: "cut_off" }]);
  });

  it("does not repeat a job that has its own record, nor bring it back once removed", async () => {
    await sample();
    const history = store({ logFile });
    await history.add(record({ jobId: "a", finishedAt: "2026-05-30T08:00:05.000Z" }));
    await history.add(record({ jobId: "b", attempt: 2, kind: "statement_read", output: statement(), finishedAt: "2026-05-30T09:05:00.000Z" }));
    const { entries, total } = await history.list({});
    expect(total).toBe(6);
    const own = entries.find((e) => e.jobId === "a")!;
    expect(own.summary?.title).toMatch(/INV-0042/);
    expect(await history.remove(own.id)).toBe(true);
    const past = entries.find((e) => e.jobId === "c")!;
    expect(await history.remove(past.id)).toBe(true);
    expect(await history.remove(past.id)).toBe(false);
    expect(await history.get(past.id)).toBeNull();
    for (const reader of [history, store({ logFile })])
      expect((await reader.list({})).entries.map((e) => `${e.jobId}${e.attempt}`)).toEqual(["d1", "b2", "b1", "cut1"]);
  });

  it("clear hides them for good and leaves the log alone; later jobs do appear", async () => {
    await sample();
    const before = await readFile(logFile, "utf8");
    const { mtimeMs } = await stat(logFile);
    const history = store({ logFile });
    await history.add(record());
    // Finished "after" now: the clock was moved back.
    await history.add(record({ jobId: "future", finishedAt: "2026-06-03T00:00:00.000Z" }));
    expect(await history.clear()).toBe(8);
    // A line cut by a crash spoils neither the previous mark nor the next one.
    await appendFile(join(dir, HISTORY_HIDDEN_FILE), '{"hide":"log-');
    expect((await store({ logFile }).list({})).total).toBe(0);
    expect(await readFile(logFile, "utf8")).toBe(before);
    expect((await stat(logFile)).mtimeMs).toBe(mtimeMs);
    const next = (id: string, time: string) =>
      JSON.stringify({ time, level: "info", event: "job_done", ...job(id), ms: 5, status: "ok" }) + "\n";
    await appendFile(logFile, next("future", "2026-06-03T00:00:00.000Z") + next("new", "2026-06-02T00:00:00.000Z") + next("new2", "2026-06-02T00:01:00.000Z"));
    const later = store({ logFile, now: at("2026-06-04T00:00:00Z") });
    const { entries } = await later.list({});
    expect(entries.map((e) => e.jobId)).toEqual(["new2", "new"]);
    await later.remove(entries[0].id);
    expect((await store({ logFile, now: at("2026-06-04T00:00:00Z") }).list({})).entries.map((e) => e.jobId)).toEqual(["new"]);
  });

  it("past the retention they are not listed", async () => {
    await sample();
    expect((await store({ logFile, now: at("2026-08-28T09:00:00Z") }).list({})).entries.map((e) => e.jobId)).toEqual(["d", "b", "b", "c"]);
    expect((await store({ logFile, now: at("2026-10-01T00:00:00Z") }).list({})).total).toBe(0);
  });
});
