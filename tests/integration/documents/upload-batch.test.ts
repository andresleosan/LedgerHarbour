import { createHash, randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pendingState } from "../../../src/app/(app)/business/[businessId]/invoices/_components/pending-shared";
import { POST as checkRoute } from "../../../src/app/api/businesses/[businessId]/documents/check/route";
import { POST as uploadRoute } from "../../../src/app/api/businesses/[businessId]/documents/route";
import { GET as readingsRoute } from "../../../src/app/api/businesses/[businessId]/readings/route";
import { POST as asInvoiceRoute } from "../../../src/app/api/documents/[documentId]/as-invoice/route";
import { POST as processRoute } from "../../../src/app/api/documents/[documentId]/process/route";
import { POST as typeRoute } from "../../../src/app/api/documents/[documentId]/type/route";
import { clearCurrentIdentity, getCurrentIdentity, setCurrentIdentity } from "../../../src/modules/auth/session";
import { MAX_UPLOAD_REQUEST_BODY_BYTES, validateUpload } from "../../../src/modules/documents/file-validation";
import { listPendingInvoices } from "../../../src/modules/invoices/pending-invoices";
import { requireReadable } from "../../../src/modules/documents/upload-checks";
import { renderPdf } from "../../../src/modules/pdf/render";
import { getPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { createBusinessUploadRateLimiter, resetRateLimitersForTests } from "../../../src/modules/security/rate-limit";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";
import { inventedJpeg } from "../../unit/worker/jpeg-fixture";

// LH-082: a batch of papers, each stored and queued by its own request. Invented papers only.
const tools = vi.hoisted(() => ({ basicReader: false }));
vi.mock("../../../src/modules/invoices/tool-probe", async (importOriginal) => ({ ...(await importOriginal<object>()), basicReaderAvailable: async () => tools.basicReader }));

const identity = (id: string) => ({ providerUserId: id, email: `${id}@example.com`, displayName: id, emailVerified: true });
const pdf = () => new Uint8Array(Buffer.from(`%PDF-1.7\n% ${randomUUID()}\n1 0 obj\n<<>>\nendobj\nstartxref\n0\n%%EOF\n`));
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
async function statement() {
  const rows = ["02/11/2026 Example Cafe 3.20 1,246.80", "03/11/2026 Sample Garage 45.00 1,201.80", "05/11/2026 Card sales 210.00 1,411.80", "09/11/2026 Rent 650.00 761.80", "12/11/2026 Fee 9.50 752.30"];
  const text = ["Example Bank", `Your statement ${randomUUID()}`, "Date Description Paid out Paid in Balance", "Opening balance 1,250.00", ...rows, "Closing balance 752.30"];
  return new Uint8Array(await renderPdf({ title: "Your statement", blocks: text.map((line) => ({ type: "paragraph" as const, text: line })) }));
}

describe("uploading a batch for the local reader", () => {
  let businessId: BusinessId;
  const queue = () => getPersistenceContext().workerQueue;

  beforeEach(async () => {
    vi.stubEnv("AUTH_MODE", "firebase");
    vi.stubEnv("OCR_PROVIDER", "worker");
    vi.stubEnv("STATEMENT_READER", "worker");
    resetRateLimitersForTests();
    tools.basicReader = false;
    const owner = identity(`batch-owner-${randomUUID()}`);
    businessId = (await createApprovedBusiness(getPersistenceContext().tenancyRepository, `Batch Books ${randomUUID()}`, owner)).id;
    await setCurrentIdentity(owner);
    // The reader says it is there.
    await queue().claim({ workerId: "pc-test", kinds: ["line_proposal"], waitMs: 0 });
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await clearCurrentIdentity();
  });

  const post = (body: unknown) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const inBusiness = () => ({ params: Promise.resolve({ businessId: businessId as string }) });
  const ofDocument = (documentId: string) => ({ params: Promise.resolve({ documentId }) });
  async function upload(bytes: Uint8Array, fields: Record<string, string> = { detectStatement: "start" }, name = "invented.pdf") {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(bytes)], name, { type: "application/pdf" }));
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    const response = await uploadRoute(new Request("http://localhost", { method: "POST", body: form, headers: { "content-length": String(MAX_UPLOAD_REQUEST_BODY_BYTES) } }), inBusiness());
    return { status: response.status, headers: response.headers, body: await response.json() };
  }

  it("stores forty papers in a row and leaves every one in the queue, with nothing else to ask", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 40; index += 1) {
      const { status, body } = await upload(pdf());
      expect(status).toBe(201);
      expect(body).toMatchObject({ status: "processing", reading: { state: "queued", ahead: index } });
      expect(body).not.toHaveProperty("privateObjectKey");
      ids.push(body.id);
    }
    const all = await (await readingsRoute(new Request(`http://localhost?ids=${ids.join(",")}`), inBusiness())).json();
    expect(all.readings.map((reading: { documentId: string; state: string }) => [reading.documentId, reading.state])).toEqual(ids.map((id) => [id, "queued"]));
    expect(all.pollAfterMs).toBe(10_000);
    // Today's screen still asks for the reading: it changes nothing.
    const again = await processRoute(post({}), ofDocument(ids[0]));
    expect(again.status).toBe(202);
    expect(await again.json()).toMatchObject({ reading: { state: "queued" } });
    for (const id of ids) await queue().cancel("invoice_read", id);
  });

  it("asks the currency of a paper that shows another one the reader did not name, and not of every ticket that prints none", async () => {
    const persistence = getPersistenceContext();
    const listed = async (lines: string[], currencyReference: string | null = null) => {
      const text = [`Invented Shop ${randomUUID()}`, ...lines];
      const { body } = await upload(new Uint8Array(await renderPdf({ title: "Invoice", blocks: text.map((line) => ({ type: "paragraph" as const, text: line })) })));
      const job = await queue().claim({ workerId: "pc-test", kinds: ["invoice_read"], waitMs: 0 });
      expect(await queue().complete(job!.id, "pc-test", {
        fields: { supplier: text[0], invoiceNumber: "A-1", invoiceDate: "2026-11-04", dueDate: null, subtotal: null, taxAmount: null, total: "1200.00", currencyReference },
        supplierGstNumber: null, lines: [], textLayer: true, warnings: [], paper: { kind: "invoice", payment: "unpaid" },
      })).toBe("ok");
      const pending = await listPendingInvoices(businessId, (await getCurrentIdentity())!, {
        tenancyRepository: persistence.tenancyRepository, documentRepository: persistence.documentRepository, invoices: persistence.invoiceRepository, headings: persistence.headingRepository,
        money: persistence.moneyRepository, codings: persistence.invoiceCodingRepository, readerSettings: persistence.profileRepository, purchases: persistence.purchasesRepository,
      });
      const invoice = pending.invoices.find((one) => one.documentId === body.id)!;
      return { state: pendingState({ ...invoice, headingId: "category" }), invoice };
    };
    const asked = { state: "blocked", reason: { kind: "currency" } };
    expect((await listed(["Paper 1200.00", "Total 1200.00 CZK"])).state).toEqual(asked);
    expect((await listed(["Paper 1200.00", "Total 1200.00"], "Kc / zł")).state).toEqual(asked);
    expect((await listed(["Paper 1200.00", "Total 1200.00"])).state).toEqual({ state: "ready" });
    expect((await listed(["CAD drawings 1200.00", "Total £1200.00"])).state).toEqual({ state: "ready" });
  });

  it("leaves a paper waiting, as it was, when the basic reader asked for is not installed", async () => {
    const { body } = await upload(pdf());
    const refused = await processRoute(post({ reader: "basic" }), ofDocument(body.id));
    expect(refused.status).toBe(503);
    expect(await refused.json()).toMatchObject({ error: { code: "BASIC_READER_MISSING" } });
    expect((await queue().activeFor("invoice_read", body.id))?.status).toBe("queued");
    await queue().cancel("invoice_read", body.id);
  });

  it("takes a waiting paper out of the queue when the owner asks for the basic reader", async () => {
    const { body } = await upload(pdf());
    tools.basicReader = true;
    // This invented file has no page to read, so the basic reader gives nothing: what matters is that it was the one asked.
    expect((await processRoute(post({ reader: "basic" }), ofDocument(body.id))).status).toBe(502);
    expect(await queue().activeFor("invoice_read", body.id)).toBeNull();
    // It can go back to the queue afterwards.
    expect(await (await processRoute(post({}), ofDocument(body.id))).json()).toMatchObject({ reading: { state: "queued" } });
    await queue().cancel("invoice_read", body.id);
  });

  it("stores a statement as one, reads it, and gives the same one back when it comes again", async () => {
    const bytes = await statement();
    const first = await upload(bytes);
    expect(first).toMatchObject({ status: 201, body: { looksLike: "bank_statement", alreadyThere: false, document: { documentType: "bank_statement" }, statement: { status: "reading", progress: { state: "queued" } } } });
    expect(await upload(bytes)).toMatchObject({ status: 201, body: { alreadyThere: true, statement: { id: first.body.statement.id } } });
    // Somebody else's business says nothing of what it has.
    const owner = (await getCurrentIdentity())!;
    await setCurrentIdentity(identity("batch-stranger"));
    expect(await upload(bytes)).toMatchObject({ status: 403, body: { error: { code: "BUSINESS_ACCESS_DENIED" } } });
    expect(JSON.stringify((await upload(bytes)).body)).not.toContain(first.body.document.id);
    await setCurrentIdentity(owner);
    // Today's screen: only said, nothing stored.
    expect(await upload(await statement(), { detectStatement: "1" })).toMatchObject({ status: 200, body: { looksLike: "bank_statement" } });

    const asInvoice = await asInvoiceRoute(post({}), ofDocument(first.body.document.id));
    expect(asInvoice.status).toBe(200);
    const paper = await asInvoice.json();
    expect(paper).toMatchObject({ id: first.body.document.id, reading: { state: "queued" } });
    expect(paper).not.toHaveProperty("documentType");
    expect(await queue().activeFor("statement_read", first.body.statement.id)).toBeNull();
    await queue().cancel("invoice_read", paper.id);
  });

  it("reads as a statement the photo the owner says is one", async () => {
    const photo = inventedJpeg({ width: 1200, height: 1600, comment: randomUUID() });
    const { status, body } = await upload(photo, { detectStatement: "start" }, "IMG_0001.jpg");
    expect([status, body.reading.state]).toEqual([201, "queued"]);
    const answer = await (await typeRoute(post({ type: "bank_statement" }), ofDocument(body.id))).json();
    expect(answer).toEqual({ type: "bank_statement", statementReadingId: expect.any(String) });
    expect((await queue().activeFor("statement_read", answer.statementReadingId))?.status).toBe("queued");
    expect(await queue().activeFor("invoice_read", body.id)).toBeNull();
    await queue().cancel("statement_read", answer.statementReadingId);
  });

  it("reads as an invoice what the owner says is one, and stores nothing of a statement nobody can read", async () => {
    const bytes = await statement();
    vi.stubEnv("STATEMENT_READER", "");
    expect(await upload(bytes)).toMatchObject({ status: 200, body: { looksLike: "bank_statement", statement: null, reason: "READER_OFF" } });
    expect(await getPersistenceContext().documentRepository.listByBusinessId(businessId)).toEqual([]);
    const { status, body } = await upload(bytes, { detectStatement: "start", asInvoice: "1" });
    expect([status, body.reading.state]).toEqual([201, "queued"]);
    await queue().cancel("invoice_read", body.id);
  });

  it("says which papers are already there, before uploading and when one is refused", async () => {
    const bytes = pdf();
    const { body } = await upload(bytes, {}, "light.pdf");
    const check = await checkRoute(post({ checksums: [sha256(bytes), "0".repeat(64)] }), inBusiness());
    expect(await check.json()).toEqual({ duplicates: [expect.objectContaining({ checksum: sha256(bytes), documentId: body.id, fileName: "light.pdf", documentType: null, replaceable: false })] });
    expect((await checkRoute(post({ checksums: ["x"] }), inBusiness())).status).toBe(400);
    expect(await upload(bytes)).toMatchObject({ status: 409, body: { error: { code: "DOCUMENT_DUPLICATE_CHECKSUM", existing: { documentId: body.id } } } });
    await setCurrentIdentity(identity("batch-stranger"));
    expect((await checkRoute(post({ checksums: [sha256(bytes)] }), inBusiness())).status).toBe(403);
    await queue().cancel("invoice_read", body.id);
  });

  it("stops at the papers of a day, saying until when", async () => {
    for (let index = 0; index < 400; index += 1) await createBusinessUploadRateLimiter().limit(businessId);
    const { status, headers, body } = await upload(pdf());
    expect(status).toBe(429);
    expect(body.error).toMatchObject({ code: "BUSINESS_DAILY_LIMIT", retryAfterSeconds: expect.any(Number), resetAt: expect.any(String) });
    expect(Number(headers.get("retry-after"))).toBe(body.error.retryAfterSeconds);
    expect(await getPersistenceContext().documentRepository.listByBusinessId(businessId)).toEqual([]);
  });

  it("refuses only what it is sure nobody can read", async () => {
    const data = pdf();
    const upload = validateUpload({ name: "a.pdf", mimeType: "application/pdf", sizeBytes: data.byteLength, data });
    await expect(requireReadable(upload, true, async () => ({ passwordProtected: true, pages: null }))).rejects.toMatchObject({ code: "DOCUMENT_PASSWORD_PROTECTED" });
    await expect(requireReadable(upload, true, async () => ({ passwordProtected: false, pages: 21 }))).rejects.toMatchObject({ code: "DOCUMENT_TOO_MANY_PAGES", details: { pages: 21, maxPages: 20 } });
    await expect(requireReadable(upload, true, async () => ({ passwordProtected: false, pages: 20 }))).resolves.toBeUndefined();
    await expect(requireReadable(upload, true, async () => null)).resolves.toBeUndefined();
  });
});
