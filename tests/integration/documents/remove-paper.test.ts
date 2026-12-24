/** «Borrar este papel», through the real routes, in memory and in PostgreSQL: gone for everybody, nothing late brings it back, and never one the books rest on. */
import { randomUUID } from "node:crypto";

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});
// The app's own settling looks for its stores through the module mocked above and, from inside it, gets the unmocked one.
vi.mock("../../../src/modules/worker/settle", () => ({
  settleWorkerJob: async (job: WorkerJob, outcome: WorkerJobOutcome) => {
    const p = (globalThis as unknown as { __acceptance: { persistence: PersistenceContext } }).__acceptance.persistence;
    const [{ settleInvoiceReading }, { settleStatementReading }] = await Promise.all([import("../../../src/modules/invoices/invoice-reading"), import("../../../src/modules/bank/statement-pdf")]);
    const shared = { tenancyRepository: p.tenancyRepository, documentRepository: p.documentRepository, storage: p.storage, headings: p.headingRepository, money: p.moneyRepository, ledger: p.ledgerStore, readerSettings: p.profileRepository };
    if (job.kind === "invoice_read") await settleInvoiceReading(job, outcome, { ...shared, invoices: p.invoiceRepository, jobs: p.jobRepository, transaction: p.transaction, codings: p.invoiceCodingRepository, chart: p.chartReader });
    if (job.kind === "statement_read") await settleStatementReading(job, outcome, { ...shared, templates: p.templateRepository, bank: p.bankRepository, documents: p.documentRepository, profile: p.profileReader, readings: p.statementReadingRepository, accountDetails: p.accountDetailsRepository });
  },
}));
vi.mock("../../../src/modules/invoices/tool-probe", async (original) => ({ ...(await original<object>()), basicReaderAvailable: async () => false }));

import type { DocumentId } from "../../../src/modules/invoices/ocr-provider";
import type { PersistenceContext } from "../../../src/modules/persistence/repository-factory";
import type { WorkerJob, WorkerJobOutcome } from "../../../src/modules/worker/queue";
import { renderPdf } from "../../../src/modules/pdf/render";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";

const invoiceRead = {
  fields: { supplier: "Invented Supplier", invoiceNumber: "A-1", invoiceDate: "2026-08-04", dueDate: null, subtotal: null, taxAmount: null, total: "10.00", currencyReference: "GBP" },
  supplierGstNumber: null, lines: [], textLayer: true, warnings: [], paper: { kind: "invoice", payment: "unpaid" },
};
const statementRead = {
  bankName: "Example Bank", accountNumber: "", periodStart: "2026-08-01", periodEnd: "2026-08-31", openingBalance: "1250.00", closingBalance: "1246.80",
  pages: [{ page: 1, openingBalance: "1250.00", closingBalance: "1246.80", lines: [{ date: "2026-08-02", description: "Example Cafe", amount: "-3.20", balance: "1246.80" }] }], warnings: [],
};
async function statement() {
  const rows = ["02/08/2026 Example Cafe 3.20 1,246.80", "03/08/2026 Sample Garage 45.00 1,201.80", "05/08/2026 Card sales 210.00 1,411.80", "09/08/2026 Rent 650.00 761.80", "12/08/2026 Fee 9.50 752.30"];
  const text = ["Example Bank", `Your statement ${randomUUID()}`, "Date Description Paid out Paid in Balance", "Opening balance 1,250.00", ...rows, "Closing balance 752.30"];
  return new Uint8Array(await renderPdf({ title: "Your statement", blocks: text.map((line) => ({ type: "paragraph" as const, text: line })) }));
}

describe.each(["memory", "postgres"] as AcceptanceMode[])("deleting a paper (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;
  let bytes: Uint8Array;
  let id: string;
  beforeAll(async () => {
    restoreDate = pinDate("2026-10-05T10:00:00.000Z");
    w = await createWorld(mode, "remove");
    books = await openBooks(w, "S2");
    vi.stubEnv("OCR_PROVIDER", "worker");
    vi.stubEnv("STATEMENT_READER", "worker");
    // The reader is on.
    await w.persistence.workerQueue.claim({ workerId: "pc-test", kinds: ["line_proposal"], waitMs: 0 });
  }, 120_000);
  afterAll(async () => { vi.unstubAllEnvs(); restoreDate(); await w.close(); });
  afterEach(() => { vi.restoreAllMocks(); });

  async function upload(fields: Record<string, string> = { asInvoice: "1" }) {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(bytes)], "invented.pdf", { type: "application/pdf" }));
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return w.call<{ id: string; document?: { id: string }; error?: { code: string } }>("POST", `${w.base}/documents`, undefined, { raw: form });
  }
  async function store(fields?: Record<string, string>) {
    bytes = await statement();
    const { status, body, text } = await upload(fields);
    expect(status, text).toBe(201);
    id = (body.document ?? body).id;
  }
  const claim = async (kind: "invoice_read" | "statement_read") => {
    const job = (await w.persistence.workerQueue.claim({ workerId: "pc-test", kinds: [kind], waitMs: 0 }))!;
    if (kind === "invoice_read") expect(job).toMatchObject({ subjectId: id });
    return job.id;
  };
  const complete = (job: string, result: object = invoiceRead) => w.persistence.workerQueue.complete(job, "pc-test", result as never);
  const read = async () => { expect(await complete(await claim("invoice_read"))).toBe("ok"); expect(await invoice()).not.toBeNull(); };
  const invoice = () => w.persistence.invoiceRepository.findByDocumentId(id as DocumentId);
  const remove = (options = {}) => w.call<{ error?: { code: string; use: string; invoiceId: string | null } }>("DELETE", `/api/documents/${id}`, undefined, options);
  const removals = async (documentId = id) => (await w.persistence.tenancyRepository.listAuditEvents(w.businessId)).filter((event) => event.type === "document_removed" && event.entityId === documentId).length;
  const lists = async () => JSON.stringify(await Promise.all([`${w.base}/documents`, `${w.base}/documents?kind=other`, `${w.base}/inbox?view=pending&locale=en`, `${w.base}/invoices/pending`].map(async (path) => (await w.ok("GET", path)))));

  const starts: Record<string, () => Promise<unknown>> = {
    "waiting to be read": () => store(),
    "being read": async () => { await store(); await claim("invoice_read"); },
    "to review": async () => { await store(); await read(); },
    "could not be read": async () => { await store(); await w.persistence.workerQueue.fail(await claim("invoice_read"), "pc-test", "unreadable"); },
    "its invoice discarded": async () => { await store(); await read(); await w.ok("POST", `/api/invoices/${(await invoice())!.id}/discard`, {}); },
    "only filed": () => store({ documentType: "licence", documentYear: "2026" }),
    "a statement being read": () => store({ detectStatement: "start" }),
    "a statement to check": async () => { await store({ detectStatement: "start" }); expect(await complete(await claim("statement_read"), statementRead)).toBe("ok"); },
    "a statement that could not be read": async () => { await store({ detectStatement: "start" }); await w.persistence.workerQueue.fail(await claim("statement_read"), "pc-test", "unreadable"); },
  };
  it.each(Object.keys(starts))("%s: it is nowhere any more, and the same file can come in again", async (start) => {
    await starts[start]();
    const old = id;
    const invoiceId = (await invoice())?.id;
    expect(await lists()).toContain(old);
    const answer = await remove();
    expect([answer.status, answer.text]).toEqual([200, '{"removed":true}']);

    expect(await lists()).not.toContain(old);
    expect((await w.call("GET", `/api/documents/${old}/download`)).status).toBe(404);
    expect((await w.call("GET", `/api/documents/${old}/reading`)).status).toBe(404);
    expect((await w.call("POST", `/api/documents/${old}/as-invoice`, {})).status).toBe(404);
    expect((await w.call("POST", `/api/documents/${old}/process`, {})).status).toBe(404);
    if (invoiceId) expect((await w.call("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment: { status: "unpaid" } })).status).toBeGreaterThanOrEqual(400);
    expect(await w.persistence.workerQueue.activeFor("invoice_read", old)).toBeNull();
    // Asked again, there is nothing to delete, and it is written down once.
    expect((await remove()).status).toBe(404);
    expect(await removals()).toBe(1);

    const again = await upload(start.includes("statement") ? { detectStatement: "start" } : undefined);
    expect(again.status, again.text).toBe(201);
    id = (again.body.document ?? again.body).id;
    expect(id).not.toBe(old);
    expect(await lists()).toContain(id);
    expect((await remove()).status).toBe(200);
  });

  it("keeps the stored file: no document leaves the store before its ten years", async () => {
    await store();
    const { privateObjectKey } = (await w.persistence.documentRepository.findById(id))!;
    expect((await remove()).status).toBe(200);
    expect(await w.persistence.storage.get(privateObjectKey)).toBeTruthy();
  });

  it("a reading that ends late finds no paper to write on, even when the reader was never told", async () => {
    vi.spyOn(w.persistence.workerQueue, "cancel").mockRejectedValue(new Error("lost"));
    await store();
    const job = await claim("invoice_read");
    expect((await remove()).status).toBe(200);
    await complete(job).catch(() => undefined);
    expect(await invoice()).toBeNull();
    expect(await lists()).not.toContain(id);

    await store({ detectStatement: "start" });
    const statementJob = await claim("statement_read");
    const readings = async () => (await w.persistence.statementReadingRepository.findLatestByHash(w.businessId, (await import("node:crypto")).createHash("sha256").update(bytes).digest("hex")))!;
    expect((await remove()).status).toBe(200);
    await complete(statementJob, statementRead).catch(() => undefined);
    expect((await readings()).status).toBe("discarded");
    expect(await lists()).not.toContain(id);
  });

  it("deleted in the very moment its invoice is written: the invoice does not stay either", async () => {
    await store();
    const job = await claim("invoice_read");
    const { invoiceRepository, documentRepository } = w.persistence;
    const create = invoiceRepository.create.bind(invoiceRepository);
    vi.spyOn(invoiceRepository, "create").mockImplementation(async (draft) => { await documentRepository.remove(id); return create(draft); });
    await complete(job).catch(() => undefined);
    expect((await w.ok<{ invoices: { documentId: string }[] }>("GET", `${w.base}/invoices/pending`)).invoices.filter((waiting) => waiting.documentId === id)).toEqual([]);
    // In PostgreSQL the write is undone; memory keeps it, with no paper to be listed under.
    if (mode === "postgres") expect(await invoice()).toBeNull();
  });

  it("two at once delete it once, and an approval at the same moment never leaves an entry without its paper", async () => {
    await store();
    await read();
    expect((await Promise.all([remove(), remove()])).map((answer) => answer.status)).toContain(200);
    expect(await removals()).toBe(1);

    await store();
    await read();
    const waiting = (await invoice())!;
    await w.ok("PATCH", `/api/invoices/${waiting.id}/review`, { supplier: "Invented Supplier", invoiceDate: "2026-08-04", total: "10.00", currencyReference: "GBP", kind: "invoice", coding: [{ headingId: books.headings.Premises, amount: "10.00", gstTreatment: "exempt" }] });
    const [approval, removal] = await Promise.all([w.call("PATCH", `/api/invoices/${waiting.id}/review`, { action: "approve", payment: { status: "unpaid" } }), remove()]);
    expect([approval.status === 200, removal.status === 200].filter(Boolean), `${approval.text} ${removal.text}`).toHaveLength(1);
    const entries = await w.persistence.ledgerStore.listEntries(w.businessId, { sourceKind: "purchase_invoice", sourceId: waiting.id });
    expect(entries.length > 0).toBe(approval.status === 200);
    expect(await w.persistence.documentRepository.findById(id) !== null).toBe(approval.status === 200);
  });

  it("is refused, saying what uses it, while something in the books rests on it", async () => {
    const refused = async (use: string, invoiceId: string | null = null) => {
      const before = [await w.persistence.documentRepository.findById(id), await invoice()];
      const answer = await remove();
      expect([answer.status, answer.body.error]).toMatchObject([409, { code: "DOCUMENT_IN_USE", use, invoiceId }]);
      expect([await w.persistence.documentRepository.findById(id), await invoice()]).toEqual(before);
      expect(await removals()).toBe(0);
    };

    await store();
    await read();
    const { id: invoiceId } = (await invoice())!;
    const approve = async () => {
      const saved = await w.ok<{ updatedAt: string }>("PATCH", `/api/invoices/${invoiceId}/review`, { approving: true, supplier: "Invented Supplier", invoiceDate: "2026-08-04", total: "10.00", currencyReference: "GBP", kind: "invoice", coding: [{ headingId: books.headings.Premises, amount: "10.00", gstTreatment: "exempt" }] });
      return w.ok<{ updatedAt: string }>("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment: { status: "unpaid" }, seen: saved.updatedAt });
    };
    const { updatedAt } = await approve();
    await refused("invoice", invoiceId);
    // Undone, it holds nothing any more; approved and voided, its entries still point at the paper.
    await w.ok("POST", `/api/invoices/${invoiceId}/undo-approval`, { approvedAt: updatedAt });
    vi.setSystemTime(Date.now() + 1000);
    await approve();
    await w.ok("POST", `/api/invoices/${invoiceId}/void`, {});
    await refused("invoice", invoiceId);

    await store({ detectStatement: "start" });
    const reading = (await w.persistence.statementReadingRepository.findLiveByHash(w.businessId, (await w.persistence.documentRepository.findById(id))!.checksum))!;
    // While its lines go in, and once they are.
    const confirming = (await w.persistence.statementReadingRepository.update({ ...reading, status: "confirming", updatedAt: new Date(Date.now() + 1000).toISOString() }, reading))!;
    await refused("statement");
    const period = randomUUID();
    await w.persistence.bankRepository.createStatementPeriod({ id: period, businessId: w.businessId, moneyAccountId: books.bankAccountId, periodStart: "2026-08-01", periodEnd: "2026-08-31", openingPence: null, closingPence: null, noActivity: false, status: "open", reconciledAt: null, reconciledBy: null, documentId: id, sourceFileName: "invented.pdf", createdBy: w.ownerId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } as never);
    await w.persistence.statementReadingRepository.update({ ...confirming, status: "confirmed", statementPeriodId: period, moneyAccountId: books.bankAccountId, updatedAt: new Date(Date.now() + 2000).toISOString() }, confirming);
    await refused("statement");

    await store({ documentType: "loan", documentYear: "2026" });
    await w.ok("POST", `${w.base}/bank/loans`, { lender: "Invented Lender", principalPence: 50000, drawnOn: "2026-08-01", documentId: id });
    await refused("loan");

    await store({ documentType: "other", documentYear: "2026" });
    await w.persistence.profileRepository.syncPeriods(w.businessId, [{ kind: "gst_return", frequency: "quarterly", periodKey: "2026-Q3", periodStart: "2026-07-01", periodEnd: "2026-09-30", dueDate: "2026-10-31" }]);
    const quarter = (await w.persistence.profileRepository.findPeriod(w.businessId, "gst_return", "2026-Q3"))!;
    await w.persistence.profileRepository.updatePeriod(w.businessId, quarter.id, { filedDocumentId: id });
    await refused("filing");

    await store({ documentType: "prior_accounts", documentYear: "2025" });
    await w.persistence.yearEndRepository.saveAnswer({ businessId: w.businessId, financialYearId: books.yearId, questionKey: "opening_evidence_test", answer: { evidenceDocumentId: id }, answeredBy: w.ownerId } as never);
    await refused("year_end");
  });

  it("an undone approval leaves the paper free to go, and the books at nothing", async () => {
    await store();
    await read();
    const { id: invoiceId } = (await invoice())!;
    const balances = async () => [...await w.persistence.ledgerStore.balances(w.businessId, { to: "2026-08-31" })].filter(([, pence]) => pence !== 0);
    const before = await balances();
    await w.ok("PATCH", `/api/invoices/${invoiceId}/review`, { approving: true, supplier: "Invented Supplier", invoiceDate: "2026-08-04", total: "10.00", currencyReference: "GBP", kind: "invoice", coding: [{ headingId: books.headings.Premises, amount: "10.00", gstTreatment: "exempt" }] });
    const { updatedAt } = await w.ok<{ updatedAt: string }>("PATCH", `/api/invoices/${invoiceId}/review`, { action: "approve", payment: { status: "unpaid" } });
    expect(await balances()).not.toEqual(before);
    await w.ok("POST", `/api/invoices/${invoiceId}/undo-approval`, { approvedAt: updatedAt });
    expect((await remove()).status).toBe(200);
    expect(await balances()).toEqual(before);
    // The undo that arrives after that changes nothing either.
    await w.call("POST", `/api/invoices/${invoiceId}/undo-approval`, { approvedAt: updatedAt });
    expect(await balances()).toEqual(before);
  });

  it("is only for who can edit, in their own business", async () => {
    await store();
    const [viewer, stranger] = [await w.addPerson("viewer"), await w.addPerson(null)];
    expect((await remove({ as: viewer.identity })).status).toBe(403);
    expect((await remove({ as: stranger.identity })).status).toBe(403);
    expect((await remove({ as: null })).status).toBe(401);
    expect(await w.persistence.documentRepository.findById(id)).not.toBeNull();
  });
});
