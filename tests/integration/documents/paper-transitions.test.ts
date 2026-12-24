import { createHash, randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as listRoute, POST as uploadRoute } from "../../../src/app/api/businesses/[businessId]/documents/route";
import { POST as asInvoiceRoute } from "../../../src/app/api/documents/[documentId]/as-invoice/route";
import { POST as manualRoute } from "../../../src/app/api/documents/[documentId]/manual-invoice/route";
import { POST as processRoute } from "../../../src/app/api/documents/[documentId]/process/route";
import { DELETE as cancelRoute, GET as readingRoute } from "../../../src/app/api/documents/[documentId]/reading/route";
import { POST as typeRoute } from "../../../src/app/api/documents/[documentId]/type/route";
import { POST as discardRoute } from "../../../src/app/api/invoices/[invoiceId]/discard/route";
import { clearCurrentIdentity, setCurrentIdentity } from "../../../src/modules/auth/session";
import { existingPapers } from "../../../src/modules/documents/existing-papers";
import { MAX_UPLOAD_REQUEST_BODY_BYTES } from "../../../src/modules/documents/file-validation";
import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import { renderPdf } from "../../../src/modules/pdf/render";
import { getPersistenceContext } from "../../../src/modules/persistence/repository-factory";
import { createStatementReadingRateLimiter, resetRateLimitersForTests } from "../../../src/modules/security/rate-limit";
import type { BusinessId } from "../../../src/modules/tenancy/types";
import { createApprovedBusiness } from "../../helpers/business-fixtures";

// LH-082: a paper can be a purchase, a statement or another kind, and the owner can change their mind. Every road between
// them, two changes long, from every state: whatever happened, the paper can still be moved on and the answers say what is there.
vi.mock("../../../src/modules/invoices/tool-probe", async (importOriginal) => ({ ...(await importOriginal<object>()), basicReaderAvailable: async () => false }));

const identity = (id: string) => ({ providerUserId: id, email: `${id}@example.com`, displayName: id, emailVerified: true });
async function statement() {
  const rows = ["02/11/2026 Example Cafe 3.20 1,246.80", "03/11/2026 Sample Garage 45.00 1,201.80", "05/11/2026 Card sales 210.00 1,411.80", "09/11/2026 Rent 650.00 761.80", "12/11/2026 Fee 9.50 752.30"];
  const text = ["Example Bank", `Your statement ${randomUUID()}`, "Date Description Paid out Paid in Balance", "Opening balance 1,250.00", ...rows, "Closing balance 752.30"];
  return new Uint8Array(await renderPdf({ title: "Your statement", blocks: text.map((line) => ({ type: "paragraph" as const, text: line })) }));
}
const invoiceRead = {
  fields: { supplier: "Invented Supplier", invoiceNumber: "A-1", invoiceDate: "2026-11-04", dueDate: null, subtotal: null, taxAmount: null, total: "10.00", currencyReference: "GBP" },
  supplierGstNumber: null, lines: [], textLayer: true, warnings: [], paper: { kind: "invoice", payment: "unpaid" },
};

describe("changing what a paper is", () => {
  let businessId: BusinessId;
  let bytes: Uint8Array;
  let id: string;
  const all = () => getPersistenceContext();
  const post = (body: unknown) => new Request("http://localhost", { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  const inBusiness = () => ({ params: Promise.resolve({ businessId: businessId as string }) });
  const paper = () => ({ params: Promise.resolve({ documentId: id }) });
  const answer = async (response: Response) => ({ status: response.status, body: await response.json() });

  beforeEach(async () => {
    vi.stubEnv("AUTH_MODE", "firebase");
    vi.stubEnv("OCR_PROVIDER", "worker");
    vi.stubEnv("STATEMENT_READER", "worker");
    await fresh();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await clearCurrentIdentity();
  });

  async function fresh() {
    resetRateLimitersForTests();
    const owner = identity(`moves-${randomUUID()}`);
    businessId = (await createApprovedBusiness(all().tenancyRepository, `Moves ${randomUUID()}`, owner)).id;
    await setCurrentIdentity(owner);
    await all().workerQueue.claim({ workerId: "pc-test", kinds: ["line_proposal"], waitMs: 0 });
  }
  async function upload(fields: Record<string, string>) {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(bytes)], "invented.pdf", { type: "application/pdf" }));
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return answer(await uploadRoute(new Request("http://localhost", { method: "POST", body: form, headers: { "content-length": String(MAX_UPLOAD_REQUEST_BODY_BYTES) } }), inBusiness()));
  }
  const stored = async () => (await all().documentRepository.findById(id))!;
  const invoiceOf = () => all().invoiceRepository.findByDocumentId(id as DocumentId);
  const claimIt = async (kind: "invoice_read" | "statement_read") => {
    const job = await all().workerQueue.claim({ workerId: "pc-test", kinds: [kind], waitMs: 0 });
    expect(job).not.toBeNull();
    return job!.id;
  };
  const read = async () => { expect(await all().workerQueue.complete(await claimIt("invoice_read"), "pc-test", invoiceRead)).toBe("ok"); };
  const failRead = async () => { await all().workerQueue.fail(await claimIt("invoice_read"), "pc-test", "unreadable"); };
  const discard = async () => { expect((await discardRoute(post({}), { params: Promise.resolve({ invoiceId: (await invoiceOf())!.id as string }) })).status).toBe(200); };
  const noStatementsLeft = async () => { for (let count = 0; count < 60; count += 1) await createStatementReadingRateLimiter(true).limit(businessId); };

  /** Every state a paper can be in, made the way the owner makes it. */
  const starts: Record<string, () => Promise<unknown>> = {
    "purchase never sent": async () => { vi.stubEnv("OCR_PROVIDER", ""); await store({ asInvoice: "1" }); vi.stubEnv("OCR_PROVIDER", "worker"); },
    "purchase waiting": () => store({ asInvoice: "1" }),
    "purchase being read": async () => { await store({ asInvoice: "1" }); await claimIt("invoice_read"); },
    "purchase to review": async () => { await store({ asInvoice: "1" }); await read(); },
    "purchase failed": async () => { await store({ asInvoice: "1" }); await failRead(); },
    "purchase failed for good": async () => {
      await store({ asInvoice: "1" }); await failRead();
      for (let count = 0; count < 2; count += 1) { expect((await processRoute(post({}), paper())).status).toBe(202); await failRead(); }
    },
    "purchase discarded": async () => { await store({ asInvoice: "1" }); await read(); await discard(); },
    "purchase approved": async () => {
      await store({ asInvoice: "1" }); await read();
      const invoice = (await invoiceOf())!;
      await all().invoiceRepository.updateIfUnchanged({ ...invoice, reviewState: "approved", paymentStatus: "unpaid", updatedAt: new Date().toISOString() }, invoice.reviewState, invoice.updatedAt);
      await all().documentRepository.setStatus(id, "approved");
    },
    "statement being read": () => store({ detectStatement: "start" }),
    "statement whose reading failed": async () => { await store({ detectStatement: "start" }); await all().workerQueue.fail(await claimIt("statement_read"), "pc-test", "unreadable"); },
    "statement nobody could start": async () => { await store({ asInvoice: "1" }); await noStatementsLeft(); await moves["it is a statement"](); },
    "another kind of paper": () => store({ documentType: "loan", documentYear: "2026" }),
  };
  async function store(fields: Record<string, string>) {
    const { status, body } = await upload(fields);
    expect(status).toBe(201);
    id = (body.document ?? body).id;
  }

  /** What the owner can do with a paper; each checks that its own answer is true. */
  const moves: Record<string, () => Promise<unknown>> = {
    "it is a statement": () => type("bank_statement"),
    "it is a loan": () => type("loan"),
    "it is an invoice": async () => {
      const { status, body } = await answer(await asInvoiceRoute(post({}), paper()));
      expect(status).toBe(200);
      const now = await stored();
      expect(now.documentType).toBeUndefined();
      expect(body).toMatchObject({ id, status: now.status });
      await tellsTheTruth(body.reading);
    },
    "uploaded again": () => again({ detectStatement: "start" }),
    "uploaded again as an invoice": () => again({ asInvoice: "1", detectStatement: "start" }),
    "uploaded again as a licence": () => again({ documentType: "licence", documentYear: "2026" }),
    "uploaded again with no statement readings left": async () => { await noStatementsLeft(); await again({ detectStatement: "start" }); resetRateLimitersForTests(); },
  };
  async function type(wanted: string) {
    const before = await stored();
    const { status, body } = await answer(await typeRoute(post({ type: wanted }), paper()));
    const now = await stored();
    if (before.status === "approved") {
      expect([status, now]).toEqual([409, before]);
      return;
    }
    expect([status, body.type, now.documentType]).toEqual([200, wanted, wanted]);
    expect(body.statementReadingId).toBe(wanted === "bank_statement" ? (await live())?.id ?? null : null);
  }
  async function again(fields: Record<string, string>) {
    const before = await stored();
    const { status, body } = await upload(fields);
    const now = await stored();
    if (status === 409) {
      // Refused: nothing moved, and it says where the paper is.
      expect(now).toEqual(before);
      expect(body.error.existing).toMatchObject({ documentId: id, documentType: before.documentType ?? null, status: before.status });
      return;
    }
    if (status === 200) {
      expect(body).toMatchObject({ looksLike: "bank_statement", statement: null, reason: "READING_LIMIT" });
      expect(now).toEqual(before);
      return;
    }
    expect(status).toBe(201);
    if (body.looksLike) {
      expect(now.documentType).toBe("bank_statement");
      expect(body).toMatchObject({ document: { id, documentType: "bank_statement" }, statement: { id: (await live())!.id } });
    } else {
      expect(now.documentType).toBe(fields.documentType);
      expect(body).toMatchObject({ id, status: now.status, ...(fields.documentType ? { documentType: fields.documentType } : {}) });
      if (!fields.documentType) await tellsTheTruth(body.reading);
    }
  }
  const live = () => all().statementReadingRepository.findLiveByHash(businessId, createHash("sha256").update(bytes).digest("hex"));

  async function tellsTheTruth(reading: { state: string; invoiceId: string | null }) {
    const invoice = await invoiceOf();
    const job = await all().workerQueue.activeFor("invoice_read", id);
    if (reading.state === "ready") expect([invoice?.id, invoice?.voidedAt ?? null]).toEqual([reading.invoiceId, null]);
    else expect(invoice).toBeNull();
    if (reading.state === "queued" || reading.state === "reading") expect(job).not.toBeNull();
    else expect(job).toBeNull();
  }

  /** The paper is somewhere the owner can see, and what that place offers works. */
  async function hasAWayOut() {
    const now = await stored();
    const [there] = await existingPapers(businessId, [now.checksum], { documentRepository: all().documentRepository, invoices: all().invoiceRepository, readings: all().statementReadingRepository });
    const { documents } = await (await listRoute(new Request("http://localhost"), inBusiness())).json();
    const listed = documents.find((document: { id: string }) => document.id === id);
    if (now.documentType !== undefined) {
      expect(listed).toBeUndefined();
      const others = await (await listRoute(new Request("http://localhost?kind=other"), inBusiness())).json();
      expect(others.documents.map((document: { id: string }) => document.id)).toContain(id);
      if (now.documentType === "bank_statement") {
        const reading = await live();
        expect(there).toMatchObject({ statementReadingId: reading?.id ?? null, replaceable: reading === null, discarded: false });
        // Said to be replaceable, sending it again reads it.
        if (!reading) { resetRateLimitersForTests(); expect(await upload({ detectStatement: "start" })).toMatchObject({ status: 201, body: { statement: { status: "reading" } } }); }
      }
      await moves["it is an invoice"]();
      return hasAWayOut();
    }
    expect(listed).toBeDefined();
    if (now.status === "approved") return;
    if (there.discarded) {
      expect(listed.discarded).toBe(true);
      await moves["it is an invoice"]();
      expect((await stored()).status).toBe("needs_review");
      return;
    }
    const reading = await (await readingRoute(new Request("http://localhost"), paper())).json();
    await tellsTheTruth(reading);
    if (reading.state === "queued" || reading.state === "reading") {
      expect((await cancelRoute(new Request("http://localhost", { method: "DELETE" }), paper())).status).toBe(200);
      return hasAWayOut();
    }
    if (reading.state === "ready") return expect(now.status).toBe("needs_review");
    if (listed.canRetry) return expect((await processRoute(post({}), paper())).status).toBe(202);
    expect([reading.state, there.replaceable]).toEqual(["failed", true]);
    expect((await manualRoute(post({}), paper())).status).toBe(201);
  }

  it.each(Object.keys(starts))("%s: every two changes leave a way on", async (start) => {
    const roads = [[], ...Object.keys(moves).flatMap((first) => [[first], ...Object.keys(moves).filter((second) => second !== first).map((second) => [first, second])])];
    for (const road of roads) {
      try {
        await fresh();
        bytes = await statement();
        await starts[start]();
        resetRateLimitersForTests();
        for (const move of road) await moves[move]();
        await hasAWayOut();
      } catch (error) {
        throw new Error(`${start} → ${road.join(" → ")}: ${(error as Error).message}`, { cause: error });
      } finally {
        // Nothing stays in the queue the next road reads from.
        const reading = await live();
        if (reading) await all().workerQueue.cancel("statement_read", reading.id);
        if (id) await all().workerQueue.cancel("invoice_read", id);
      }
    }
  }, 120_000);

  it("leaves a confirmed statement as it is, whatever is asked, and takes the owner to it", async () => {
    bytes = await statement();
    await starts["statement being read"]();
    const reading = (await live())!;
    const confirmed = await all().statementReadingRepository.update({ ...reading, status: "confirmed", updatedAt: new Date().toISOString() }, reading);
    const before = await stored();
    expect((await asInvoiceRoute(post({}), paper())).status).toBe(409);
    expect((await typeRoute(post({ type: "loan" }), paper())).status).toBe(409);
    expect(await upload({ asInvoice: "1" })).toMatchObject({ status: 409, body: { error: { existing: { statementReadingId: reading.id, replaceable: false } } } });
    expect(await upload({ detectStatement: "start" })).toMatchObject({ status: 201, body: { alreadyThere: true, statement: { id: reading.id, status: "confirmed" } } });
    expect([await stored(), await live()]).toEqual([before, confirmed]);
    await all().workerQueue.cancel("statement_read", reading.id);
  });
});
