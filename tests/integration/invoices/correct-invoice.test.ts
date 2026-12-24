/** «Corregir», through the real routes, in memory and in PostgreSQL: the same invoice goes back, is put right and goes in once. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

// First of all, so that what it loads finds the stores of the test and not the app's own.
import "../../../src/modules/registry";
import type { Invoice } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId, InvoiceId } from "../../../src/modules/invoices/ocr-provider";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { uploadForm } from "../../acceptance/c1-flows";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";

describe.each(["memory", "postgres"] as AcceptanceMode[])("correcting an approved invoice (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;
  let serial = 0;
  beforeAll(async () => {
    restoreDate = pinDate("2026-10-05T10:00:00.000Z");
    w = await createWorld(mode, "correct");
    books = await openBooks(w, "S2");
  }, 120_000);
  afterAll(async () => { restoreDate(); await w.close(); });
  // Long after the approval: this is not «Deshacer».
  beforeEach(() => { vi.setSystemTime(Date.now() + 60 * 60 * 1000); });
  const later = () => { vi.setSystemTime(Date.now() + 1000); };

  const label = () => `paper ${serial}`;
  async function waiting(): Promise<Invoice> {
    serial += 1;
    const uploaded = await w.ok<{ id: string }>("POST", `${w.base}/documents`, undefined, { raw: uploadForm(`supplier-Supplier_${serial}-${serial}.pdf`, label()) });
    await w.ok("POST", `/api/documents/${uploaded.id}/process`, {});
    return (await w.persistence.invoiceRepository.findByDocumentId(uploaded.id as DocumentId))!;
  }
  const review = (id: string, body: object) => w.call<Invoice>("PATCH", `/api/invoices/${id}/review`, body);
  async function approve(invoice: Invoice, total: string, payment: object = { status: "unpaid" }, heading = books.headings.Premises): Promise<Invoice> {
    later();
    const saved = await review(invoice.id, { approving: true, supplier: invoice.supplier, invoiceDate: invoice.invoiceDate, total, taxAmount: "", subtotal: "", currencyReference: "GBP", kind: "invoice", coding: [{ headingId: heading, amount: total, gstTreatment: "exempt" }] });
    expect(saved.status, saved.text).toBe(200);
    later();
    const approved = await review(invoice.id, { action: "approve", payment, seen: saved.body.updatedAt });
    expect(approved.status, approved.text).toBe(200);
    return approved.body;
  }
  const correct = (invoice: Pick<Invoice, "id" | "updatedAt">, extra: object = {}, options = {}) => w.call<Invoice & { error?: { code: string } }>("POST", `/api/invoices/${invoice.id}/correct`, { seen: invoice.updatedAt, ...extra }, options);
  const paid = (amountDebited: string) => ({ status: "paid", accountId: books.bankAccountId, paidOn: "2026-08-03", amountDebited });
  const balances = async () => Object.fromEntries([...await w.persistence.ledgerStore.balances(w.businessId, { to: "2026-08-31" })].filter(([, pence]) => pence !== 0));
  const stored = async (id: string) => (await w.persistence.invoiceRepository.findById(id as InvoiceId))!;
  const entries = (id: string) => w.persistence.ledgerStore.listEntries(w.businessId, { sourceKind: "purchase_invoice", sourceId: id });
  const standing = async (id: string) => { const all = await entries(id); const cancelled = new Set(all.map((entry) => entry.reversesEntryId)); return all.filter((entry) => entry.reversesEntryId === null && !cancelled.has(entry.id)); };
  const movements = (id: string) => w.persistence.moneyRepository.listInvoiceMovements(w.businessId, id);
  const events = async (id: string) => (await w.persistence.tenancyRepository.listAuditEvents(w.businessId)).filter((event) => event.entityId === id).map((event) => event.type);

  it("£147 that was £141: out of the books while it is put right, then in once, as if it had been right from the start", async () => {
    const [wrong, right] = [await waiting(), await waiting()];
    const start = await balances();
    // What the books say of one approved right the first time.
    const reference = await approve(right, "141.00", paid("141.00"));
    const wanted = await balances();
    await w.ok("POST", `/api/invoices/${reference.id}/void`, {});
    expect(await balances()).toEqual(start);

    const approved = await approve(wrong, "147.00", paid("147.00"));
    const answer = await correct(approved);
    expect(answer.status, answer.text).toBe(200);
    expect(answer.body).toMatchObject({ id: wrong.id, reviewState: "needs_review", total: "147.00", paymentStatus: null, correctedFrom: { paymentStatus: "paid", paidAccountId: books.bankAccountId, paidOn: "2026-08-03", amountDebited: "147.00" } });
    expect(await balances()).toEqual(start);
    expect(await movements(wrong.id)).toEqual([]);
    expect(await w.persistence.documentRepository.getStatus(wrong.documentId)).toBe("needs_review");
    expect((await w.ok<{ invoices: { id: string }[] }>("GET", `${w.base}/invoices/pending`)).invoices.map((invoice) => invoice.id)).toContain(wrong.id);

    await approve(await stored(wrong.id), "141.00", paid("141.00"));
    expect(await balances()).toEqual(wanted);
    expect(await standing(wrong.id)).toHaveLength(1);
    expect((await entries(wrong.id)).length, "the first one and what cancels it stay written").toBe(3);
    expect((await movements(wrong.id)).map((movement) => movement.amount)).toEqual(["-141.00"]);
    expect((await events(wrong.id)).filter((type) => type.startsWith("invoice_approved") || type === "invoice_reopened")).toEqual(["invoice_approved", "invoice_reopened", "invoice_approved"]);
    expect(await w.domainEventFailures()).toBe(0);
  });

  it.each([["corrected", "correct"], ["undone", "undo-approval"]])("one paid before its own date and then %s leaves nothing behind", async (_name, how) => {
    const start = await balances();
    const approved = await approve(await waiting(), "100.00", { ...paid("100.00"), paidOn: "2026-07-22" });
    expect(await balances()).not.toEqual(start);
    await w.ok("POST", `/api/invoices/${approved.id}/${how}`, how === "correct" ? { seen: approved.updatedAt } : { approvedAt: approved.updatedAt });
    expect(await balances()).toEqual(start);
  });

  it("asked twice, or from a page that is out of date, or while another tab voids it, there is only ever one", async () => {
    const invoice = await waiting();
    const approved = await approve(invoice, "120.00");
    const [one, two] = await Promise.all([correct(approved), correct(approved)]);
    expect([one.status, two.status].filter((status) => status === 200).length).toBeGreaterThan(0);
    expect((await events(invoice.id)).filter((type) => type === "invoice_reopened")).toHaveLength(1);
    const again = await approve(await stored(invoice.id), "110.00");
    expect((await correct(approved)).status, "the other tab still shows the first approval").toBe(409);
    expect(await stored(invoice.id)).toMatchObject({ reviewState: "approved", updatedAt: again.updatedAt });

    await Promise.all([correct(again), w.call("POST", `/api/invoices/${invoice.id}/void`, {})]);
    expect(await standing(invoice.id)).toHaveLength(0);
    expect(await movements(invoice.id)).toEqual([]);
  });

  it("one that a bank line pays says so, and lets go of the line only when told to", async () => {
    const invoice = await waiting();
    await approve(invoice, "120.00");
    const line = await w.persistence.moneyRepository.createMovement({
      id: `line-${mode}`, businessId: w.businessId, financialYearId: books.yearId, moneyAccountId: books.bankAccountId, movementDate: "2026-08-04", narrative: "THE SUPPLIER", headingId: null, amount: "-120.00",
      origin: "statement", sourceInvoiceId: null, sourceRef: `ref-${mode}`, transferGroupId: null, deletedAt: null, createdBy: w.ownerId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    const match = () => w.persistence.allocationWriter.allocate(w.businessId, line.id, [{ source: "purchase_invoice", itemId: invoice.id, amountPence: 12000 }], w.ownerId);
    later();
    await match();
    const matched = await stored(invoice.id);
    expect(matched.paymentStatus).toBe("paid");
    const before = await balances();
    expect((await correct(matched)).body.error?.code).toBe("CORRECTION_BANK");
    expect([await stored(invoice.id), await balances()]).toEqual([matched, before]);

    later();
    const freed = await correct(matched, { releaseBank: true });
    expect(freed.status, freed.text).toBe(200);
    expect(await w.persistence.allocationReader.forMovement(w.businessId, line.id)).toEqual([]);
    // The bank's money stays counted; only what it paid for is open again.
    expect((await w.persistence.moneyRepository.findMovement(line.id, w.businessId))!.deletedAt).toBeNull();
    await approve(await stored(invoice.id), "120.00");
    later();
    await match();
    expect(await balances()).toEqual(before);

    // Voided with its line still on it, it can be reviewed again too.
    later();
    await w.ok("POST", `/api/invoices/${invoice.id}/void`, {});
    expect((await correct(await stored(invoice.id))).status).toBe(200);
    expect(await w.persistence.allocationReader.forItem(w.businessId, "purchase_invoice", invoice.id)).toEqual([]);
  });

  it("is refused in a period that is locked or filed, with nothing touched", async () => {
    const approved = await approve(await waiting(), "120.00", paid("120.00"));
    const before = [await balances(), await movements(approved.id)];
    const refused = async (code: string) => {
      const answer = await correct(approved, { releaseBank: true });
      expect([answer.status, answer.body.error?.code]).toEqual([409, code]);
      expect(await stored(approved.id)).toMatchObject({ reviewState: "approved", updatedAt: approved.updatedAt });
      expect([await balances(), await movements(approved.id)]).toEqual(before);
    };
    await w.persistence.profileRepository.syncPeriods(w.businessId, [{ kind: "gst_return", frequency: "quarterly", periodKey: "2026-Q3", periodStart: "2026-07-01", periodEnd: "2026-09-30", dueDate: "2026-10-31" }]);
    const quarter = (await w.persistence.profileRepository.findPeriod(w.businessId, "gst_return", "2026-Q3"))!;
    await w.persistence.profileRepository.updatePeriod(w.businessId, quarter.id, { status: "filed" });
    await refused("CORRECTION_FILED");
    await w.persistence.profileRepository.updatePeriod(w.businessId, quarter.id, { status: "not_started" });
    await w.ok("POST", `${w.base}/ledger/locks`, { from: "2026-08-01", to: "2026-08-31", kind: "month", reason: "August is done" });
    await refused("CORRECTION_CLOSED");
    await w.ok("POST", `${w.base}/ledger/locks/unlock`, { from: "2026-08-01", to: "2026-08-31", reason: "Not yet" });
    expect((await correct(approved, {}, { as: (await w.addPerson("viewer")).identity })).status).toBe(403);
    expect((await correct(approved)).status).toBe(200);
  });

  it("the paper of a voided or discarded invoice, uploaded again, can be reviewed again", async () => {
    const start = await balances();
    for (const how of ["void", "discard"]) {
      const invoice = await waiting();
      if (how === "void") await approve(invoice, "120.00", paid("120.00"));
      await w.ok("POST", `/api/invoices/${invoice.id}/${how}`, {});
      const again = await w.call<{ error: { code: string; existing: object } }>("POST", `${w.base}/documents`, undefined, { raw: uploadForm(`again-${serial}.pdf`, label()) });
      expect([again.status, again.body.error]).toMatchObject([409, { existing: { documentId: invoice.documentId, invoiceId: invoice.id, voided: how === "void", discarded: how === "discard" } }]);
      later();
      await w.ok("POST", `/api/documents/${invoice.documentId}/as-invoice`, {});
      const back = await stored(invoice.id);
      expect(back).toMatchObject({ voidedAt: null, reviewState: "needs_review", supplier: invoice.supplier });
      expect(await balances()).toEqual(start);
      const approved = await approve(back, "120.00");
      expect(await standing(invoice.id)).toHaveLength(1);
      await w.ok("POST", `/api/invoices/${approved.id}/void`, {});
      expect(await balances()).toEqual(start);
    }
  });

  it("a paper that was in the books and came back is not deleted: its entries still point at it", async () => {
    const approved = await approve(await waiting(), "120.00");
    expect((await correct(approved)).status).toBe(200);
    const answer = await w.call<{ error: { use: string } }>("DELETE", `/api/documents/${approved.documentId}`);
    expect([answer.status, answer.body.error?.use]).toEqual([409, "ledger"]);
  });
});
