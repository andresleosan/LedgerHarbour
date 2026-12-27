import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PaperQueue, UPLOADS_AT_ONCE, type Paper } from "@/app/(app)/business/[businessId]/upload/paper-queue";
import { groupOf, stateOf } from "@/app/(app)/business/[businessId]/upload/paper-text";
import { takeHandedFile } from "@/app/(app)/business/[businessId]/movements/import/handed-file";
import { fingerprintOf, fitWithin } from "@/app/(app)/business/[businessId]/upload/upload-file";
import { messages } from "@/i18n/config";

// Invented files. The server is a table of answers: what is checked is what the browser sends, and when.
const file = (name: string, content = name) => new File([content], name, { type: "application/pdf" });
const view = (state: string, more: object = {}) => ({ state, readerOnline: true, invoiceId: null, failure: null, canRetry: false, basicReader: false, expiresAt: null, ahead: 0, autoApproved: false, ...more });
const answer = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });
const steps = (queue: PaperQueue) => queue.getState().papers.map((paper: Paper) => paper.step);

let calls: { url: string; body: unknown }[] = [];
let uploads: (name: string, nth: number) => Response | Promise<Response>;
let readings: (ids: string[]) => unknown;
let duplicates: (checksums: string[]) => unknown[];
let inFlight = 0;
let mostInFlight = 0;
const sent = (part: string) => calls.filter(({ url }) => url.includes(part));
const events = new EventTarget();
const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
const stored = new Map<string, string>();
let isOnline = true;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  calls = []; inFlight = 0; mostInFlight = 0; isOnline = true; stored.clear(); page.visibilityState = "visible";
  uploads = (name) => answer({ id: `doc-${name}`, reading: view("queued") }, 201);
  readings = (ids) => ({ readings: ids.map((documentId) => ({ documentId, ...view("queued") })), missing: [], pollAfterMs: 10_000 });
  duplicates = () => [];
  hashing = 0;
  const { subtle } = globalThis.crypto;
  const bytes = Blob.prototype.arrayBuffer;
  const counted = async <T>(work: Promise<T>) => { hashing += 1; try { return await work; } finally { hashing -= 1; } };
  vi.spyOn(Blob.prototype, "arrayBuffer").mockImplementation(function (this: Blob) { return counted(bytes.call(this)); });
  vi.spyOn(subtle, "digest").mockImplementation(((algorithm: string, data: ArrayBuffer) => counted(SubtleCrypto.prototype.digest.call(subtle, algorithm, data))) as typeof subtle.digest);
  vi.stubGlobal("window", Object.assign(events, { sessionStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, value), removeItem: (key: string) => void stored.delete(key) } }));
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", { get onLine() { return isOnline; } });
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body });
    if (url.endsWith("/documents/check")) return answer({ duplicates: duplicates((JSON.parse(String(init!.body)) as { checksums: string[] }).checksums) });
    if (url.endsWith("/documents") && init?.method === "POST") {
      if (!isOnline) throw new TypeError("Failed to fetch");
      const name = ((init.body as FormData).get("file") as File).name;
      inFlight += 1; mostInFlight = Math.max(mostInFlight, inFlight);
      const nth = calls.filter((call) => call.body instanceof FormData && (call.body.get("file") as File).name === name).length;
      await new Promise((resolve) => setTimeout(resolve, 100));
      inFlight -= 1;
      return uploads(name, nth);
    }
    if (url.includes("/readings?ids=")) return answer(readings(url.split("ids=")[1].split(",")));
    return answer({}, 404);
  });
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
/** Lets the real SHA-256 finish as well as the pretended clock, however busy the machine is: no turn passes while one is under way. */
let hashing = 0;
const pass = async (ms: number) => { for (let left = ms; left > 0; left -= 50) { await vi.advanceTimersByTimeAsync(50); do await new Promise((resolve) => setImmediate(resolve)); while (hashing > 0); } };
/** Until something is so: how long the real SHA-256 takes is not the test's business. */
const until = async (so: () => boolean) => { for (let turn = 0; turn < 400 && !so(); turn += 1) await pass(50); expect(so()).toBe(true); };
const all = (queue: PaperQueue, step: string) => () => steps(queue).every((value) => value === step);
const twelve = Array.from({ length: 12 }, (_, index) => file(`p${index}.pdf`));

describe("the papers a browser sends", () => {
  it("keeps a bank CSV for the import and sends the rest", async () => {
    const queue = new PaperQueue("b1");
    queue.subscribe(() => undefined);
    const csv = new File(["Date,Description,Amount\n"], "march.CSV", { type: "application/vnd.ms-excel" });
    queue.add([csv, file("invoice.pdf")]);
    await until(() => steps(queue).join() === "statement,reading");
    expect(sent("/documents").filter(({ body }) => body instanceof FormData)).toHaveLength(1);
    const [paper] = queue.getState().papers;
    expect(groupOf(paper)).toBe("review");
    expect(stateOf(paper, messages.es, "es")).toEqual({ text: "Los CSV del banco entran por «Importar extracto».", tone: "doubt" });
    // The import page takes it with it, once, and it leaves this list; it is not offered to another business.
    queue.toImport(paper.key);
    expect(steps(queue)).toEqual(["reading"]);
    expect(takeHandedFile("b2")).toBeNull();
    queue.add([csv]);
    await until(() => steps(queue).join() === "reading,statement");
    queue.toImport(queue.getState().papers[1].key);
    expect(takeHandedFile("b1")).toBe(csv);
    expect(takeHandedFile("b1")).toBeNull();
    queue.stop();
  });

  it("sends twelve three at a time and follows them all with one question", async () => {
    const queue = new PaperQueue("b1");
    queue.subscribe(() => undefined);
    queue.add(twelve);
    await until(all(queue, "reading"));
    expect(mostInFlight).toBe(UPLOADS_AT_ONCE);
    calls = [];
    await pass(3000);
    expect(sent("/readings?ids=")).toHaveLength(1);
    expect(sent("/readings?ids=")[0].url.split("ids=")[1].split(",")).toHaveLength(12);
    // Only waiting their turn: the server says to come back in 10 s.
    await pass(9000);
    expect(sent("/readings?ids=")).toHaveLength(1);
    queue.stop();
  });

  it("waits what the server asks when there are too many, and goes on with no button", async () => {
    uploads = (name, nth) => (name === "p3.pdf" && nth === 1 ? answer({ error: { code: "RATE_LIMITED", retryAfterSeconds: 5 } }, 429, { "Retry-After": "5" }) : answer({ id: `doc-${name}`, reading: view("queued") }, 201));
    const queue = new PaperQueue("b1");
    queue.add(twelve);
    await until(() => queue.getState().hold?.reason === "limit");
    await pass(200);
    const before = calls.filter((call) => call.body instanceof FormData).length;
    expect(before).toBeLessThan(12);
    await pass(3000);
    expect(calls.filter((call) => call.body instanceof FormData)).toHaveLength(before);
    await until(all(queue, "reading"));
    expect(queue.getState().hold).toBeNull();
    queue.stop();
  });

  it("does not send a paper the business already has, nor the same one twice", async () => {
    const known = await fingerprintOf(file("again.pdf", "same words"));
    duplicates = (checksums) => checksums.filter((checksum) => checksum === known).map((checksum) => ({ checksum, documentId: "doc-old", invoiceId: "inv-old", statementReadingId: null, replaceable: false }));
    const queue = new PaperQueue("b1");
    queue.add([file("again.pdf", "same words"), file("new.pdf"), file("new-copy.pdf", "new.pdf")]);
    await until(() => steps(queue).every((step) => step !== "waiting" && step !== "sending"));
    expect(steps(queue)).toEqual(["duplicate", "reading", "duplicate"]);
    expect(queue.getState().papers[0].existing?.invoiceId).toBe("inv-old");
    expect(calls.filter((call) => call.body instanceof FormData)).toHaveLength(1);
    queue.stop();
  });

  it("sends again one whose reading had failed", async () => {
    duplicates = (checksums) => checksums.map((checksum) => ({ checksum, documentId: "doc-old", invoiceId: null, statementReadingId: null, replaceable: true }));
    const queue = new PaperQueue("b1");
    queue.add([file("a.pdf")]);
    await until(all(queue, "reading"));
    queue.stop();
  });

  it("waits offline and goes on when the connection is back", async () => {
    isOnline = false;
    const queue = new PaperQueue("b1");
    queue.add([file("a.pdf"), file("b.pdf")]);
    await pass(60_000);
    expect(steps(queue)).toEqual(["waiting", "waiting"]);
    expect(queue.getState().hold?.reason).toBe("offline");
    isOnline = true;
    events.dispatchEvent(new Event("online"));
    await until(all(queue, "reading"));
    expect(queue.getState().hold).toBeNull();
    queue.stop();
  });

  it("knows its own paper when the first answer was lost on the way", async () => {
    uploads = (_name, nth) => { if (nth === 1) throw new TypeError("network"); return answer({ error: { code: "DOCUMENT_DUPLICATE_CHECKSUM", existing: { documentId: "doc-a", invoiceId: null, statementReadingId: null } } }, 409); };
    const queue = new PaperQueue("b1");
    queue.add([file("a.pdf")]);
    await until(all(queue, "reading"));
    expect(queue.getState().papers[0]).toMatchObject({ step: "reading", documentId: "doc-a" });
    queue.stop();
  });

  it("does not give for read a paper whose invoice had been discarded, though the first answer was lost", async () => {
    uploads = (_name, nth) => { if (nth === 1) throw new TypeError("network"); return answer({ error: { code: "DOCUMENT_DUPLICATE_CHECKSUM", existing: { documentId: "doc-a", invoiceId: "inv-a", statementReadingId: null, discarded: true } } }, 409); };
    const queue = new PaperQueue("b1");
    queue.add([file("a.pdf")]);
    await until(all(queue, "duplicate"));
    expect(queue.getState().papers[0]).toMatchObject({ step: "duplicate", existing: { documentId: "doc-a", discarded: true } });
    queue.stop();
  });

  it("asks nothing with the tab hidden or nobody looking, and at once on coming back", async () => {
    const queue = new PaperQueue("b1");
    const leave = queue.subscribe(() => undefined);
    queue.add([file("a.pdf")]);
    await until(all(queue, "reading"));
    page.visibilityState = "hidden";
    page.dispatchEvent(new Event("visibilitychange"));
    calls = [];
    await pass(30_000);
    expect(calls).toHaveLength(0);
    page.visibilityState = "visible";
    page.dispatchEvent(new Event("visibilitychange"));
    await pass(100);
    expect(sent("/readings?ids=")).toHaveLength(1);
    leave();
    calls = [];
    await pass(30_000);
    expect(calls).toHaveLength(0);
    queue.stop();
  });

  it("keeps only ids for a reload, and takes up the readings from them", async () => {
    const queue = new PaperQueue("b1", { remember: true });
    queue.add([file("Private Name.pdf")]);
    await until(all(queue, "reading"));
    expect(stored.get("lh:papers:b1")).toBe(JSON.stringify([["doc-Private Name.pdf"]]).replace("doc-Private Name.pdf", queue.getState().papers[0].documentId!));
    stored.set("lh:papers:b1", JSON.stringify([["doc-1"], ["doc-2", "statement-2"]]));
    const again = new PaperQueue("b1", { remember: true });
    expect(again.getState().papers.map(({ documentId, step, name }) => [documentId, step, name])).toEqual([["doc-1", "reading", ""], ["doc-2", "statement", ""]]);
    queue.stop(); again.stop();
  });

  it("brings back the one that was discarded, without sending the file", async () => {
    duplicates = (checksums) => [{ checksum: checksums[0], documentId: "doc-old", invoiceId: "i-old", statementReadingId: null, replaceable: false, discarded: true }];
    const queue = new PaperQueue("b1");
    queue.add([file("thrown.pdf")]);
    await until(all(queue, "duplicate"));
    expect(groupOf(queue.getState().papers[0])).toBe("help");
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => (url === "/api/documents/doc-old/as-invoice" ? answer({ reading: view("queued") }) : real(url, init)));
    await queue.asInvoice(queue.getState().papers[0].key);
    expect(queue.getState().papers[0]).toMatchObject({ step: "reading", documentId: "doc-old", existing: undefined });
    expect(calls.filter((call) => call.body instanceof FormData)).toHaveLength(0);
    queue.stop();
  });

  it("works with a server that does not send the paper to be read by itself", async () => {
    uploads = (name) => answer({ id: `doc-${name}` }, 201);
    const queue = new PaperQueue("b1");
    queue.add([file("a.pdf")]);
    await until(all(queue, "reading"));
    expect(sent("/process")).toHaveLength(1);
    queue.stop();
  });
});

describe("a photo made to fit", () => {
  it("keeps its shape and never grows", () => {
    expect(fitWithin(8000, 6000)).toEqual({ width: 4000, height: 3000 });
    expect(fitWithin(3000, 9000)).toEqual({ width: 1333, height: 4000 });
    expect(fitWithin(1200, 900)).toEqual({ width: 1200, height: 900 });
  });
});

describe("what the first journey left behind", () => {
  it("shows as kept a paper that is only filed, when its first answer was lost", async () => {
    uploads = (_name, nth) => { if (nth === 1) throw new TypeError("network"); return answer({ error: { code: "DOCUMENT_DUPLICATE_CHECKSUM", existing: { documentId: "doc-a", invoiceId: null, statementReadingId: null } } }, 409); };
    readings = (ids) => ({ readings: [], missing: ids, pollAfterMs: null });
    const queue = new PaperQueue("b1");
    queue.subscribe(() => undefined);
    queue.add([file("licence.pdf")], { type: "licence", year: "2026" });
    await until(() => steps(queue)[0] === "kept" || steps(queue).length === 0);
    await pass(500);
    expect(queue.getState().papers[0]).toMatchObject({ step: "kept", documentId: "doc-a" });
    queue.stop();
  });

  it("stops asking and sending when the session has ended, and goes on with everything once somebody looks again signed in", async () => {
    let signedIn = false;
    uploads = (name) => (signedIn ? answer({ id: `doc-${name}`, reading: view("queued") }, 201) : answer({ error: { code: "IDENTITY_REQUIRED" } }, 401));
    const queue = new PaperQueue("b1");
    queue.subscribe(() => undefined);
    queue.add(twelve);
    await until(() => queue.getState().signedOut === true);
    await pass(1000);
    expect(steps(queue).every((step) => step === "waiting")).toBe(true);
    calls = [];
    await pass(30_000);
    expect(calls).toHaveLength(0);
    signedIn = true;
    page.dispatchEvent(new Event("visibilitychange"));
    await until(all(queue, "reading"));
    expect(queue.getState().signedOut).toBeFalsy();
    expect(queue.getState().papers).toHaveLength(12);
    queue.stop();
  });
});
