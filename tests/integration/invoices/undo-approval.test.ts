/** «Deshacer» on an approval, through the real routes, in memory and in PostgreSQL: the books must end as if the tap had never been. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../src/modules/auth/session", async (original) => ({ ...(await original<object>()), getCurrentIdentity: async () => ((globalThis as { __acceptance?: { identity?: unknown } }).__acceptance?.identity ?? null) }));
vi.mock("../../../src/modules/persistence/repository-factory", async (original) => {
  const actual = await original<typeof import("../../../src/modules/persistence/repository-factory")>();
  return { ...actual, getPersistenceContext: () => (globalThis as { __acceptance?: { persistence?: ReturnType<typeof actual.getPersistenceContext> } }).__acceptance?.persistence ?? actual.getPersistenceContext() };
});

import type { Invoice } from "../../../src/modules/invoices/invoice-service";
import type { DocumentId, InvoiceId } from "../../../src/modules/invoices/ocr-provider";
import { UNDO_APPROVAL_MS } from "../../../src/modules/invoices/undo-approval";
import { openBooks, type OpenBooks } from "../../acceptance/books";
import { uploadForm } from "../../acceptance/c1-flows";
import { createWorld, pinDate, type AcceptanceMode, type World } from "../../acceptance/harness";

describe.each(["memory", "postgres"] as AcceptanceMode[])("undoing an approval (%s)", (mode) => {
  let w: World;
  let books: OpenBooks;
  let restoreDate: () => void;
  let serial = 0;
  beforeAll(async () => {
    restoreDate = pinDate("2026-10-05T10:00:00.000Z");
    w = await createWorld(mode, "undo");
    books = await openBooks(w, "S2");
  }, 120_000);
  afterAll(async () => { restoreDate(); await w.close(); });
  beforeEach(() => { vi.setSystemTime(Date.now() + 10 * UNDO_APPROVAL_MS); });

  /** A paper read and waiting, from its own supplier; the reader leaves the supplier's name in doubt. */
  async function waiting(supplier = `Supplier ${serial += 1}`): Promise<Invoice> {
    const uploaded = await w.ok<{ id: string; document?: { id: string } }>("POST", `${w.base}/documents`, undefined, { raw: uploadForm(`supplier-${supplier.replace(/ /g, "_")}-${serial += 1}.pdf`, `paper ${serial}`) });
    const documentId = (uploaded.document?.id ?? uploaded.id) as DocumentId;
    await w.ok("POST", `/api/documents/${documentId}/process`, {});
    return (await w.persistence.invoiceRepository.findByDocumentId(documentId))!;
  }
  const review = (id: string, body: object) => w.call<Invoice>("PATCH", `/api/invoices/${id}/review`, body);
  const heading = () => books.headings.Premises;
  /** The two requests of the owner's tap: what is on the screen is saved as checked, and approved. */
  async function approve(invoice: Invoice, payment: object = { status: "unpaid" }, extra: object = {}): Promise<Invoice> {
    const saved = await review(invoice.id, { approving: true, seen: invoice.updatedAt, supplier: invoice.supplier, invoiceDate: invoice.invoiceDate, total: invoice.total, currencyReference: "GBP", kind: "invoice", coding: [{ headingId: heading(), amount: "120.00", gstTreatment: "exempt", ...extra }] });
    expect(saved.status, saved.text).toBe(200);
    const approved = await review(invoice.id, { action: "approve", payment, seen: saved.body.updatedAt });
    expect(approved.status, approved.text).toBe(200);
    return approved.body;
  }
  const undo = (id: string, approvedAt: string, options = {}) => w.call<Invoice & { error?: { code: string } }>("POST", `/api/invoices/${id}/undo-approval`, { approvedAt }, options);
  const paid = (extra: object = {}) => ({ status: "paid", accountId: books.bankAccountId, paidOn: "2026-08-03", amountDebited: "120.00", ...extra });
  const balances = async () => Object.fromEntries([...await w.persistence.ledgerStore.balances(w.businessId, { to: "2026-08-31" })].filter(([, pence]) => pence !== 0));
  const stored = async (id: string) => (await w.persistence.invoiceRepository.findById(id as InvoiceId))!;
  /** Everything about the invoice and the books that the tap touches. */
  async function picture(invoice: Invoice) {
    const { contactId, ...row } = await stored(invoice.id);
    // A field that is empty and one that was never written are the same; an invoice is an invoice until said otherwise.
    const rest = Object.fromEntries(Object.entries({ ...row, kind: row.kind ?? "invoice", updatedAt: null }).filter(([, value]) => value !== null && value !== undefined)) as typeof row;
    const contact = contactId ? await w.persistence.purchasesRepository.findContactById(w.businessId, contactId) : null;
    return {
      invoice: rest, balances: await balances(),
      coding: await w.persistence.invoiceCodingRepository.list(w.businessId, invoice.id), lines: await w.persistence.purchasesRepository.listInvoiceLines(w.businessId, invoice.id),
      movements: await w.persistence.moneyRepository.listInvoiceMovements(w.businessId, invoice.id), document: await w.persistence.documentRepository.getStatus(invoice.documentId),
      supplier: contact && [contact.defaultHeadingId, contact.defaultGstTreatment, contact.defaultMoneyAccountId, contact.gstNumber],
    };
  }

  it.each([["not paid yet", () => ({ status: "unpaid" })], ["paid from the bank", () => paid()], ["paid privately", () => ({ status: "paid_privately" })]])("leaves everything as it was before the tap: %s", async (_name, payment) => {
    const invoice = await waiting();
    const before = await picture(invoice);
    expect(before.invoice.confidenceData.supplier).toBe(0.75);
    const approved = await approve(invoice, payment());
    expect(await balances()).not.toEqual(before.balances);

    const undone = await undo(invoice.id, approved.updatedAt);
    expect(undone.status, undone.text).toBe(200);
    expect(await picture(invoice)).toEqual(before);
    const events = (await w.persistence.tenancyRepository.listAuditEvents(w.businessId)).filter((event) => event.entityId === invoice.id).map((event) => event.type);
    expect(events.slice(-2)).toEqual(["invoice_approved", "invoice_approval_undone"]);

    // And it goes in again, once.
    const again = await approve(await stored(invoice.id), payment());
    expect(again.reviewState).toBe("approved");
    const live = (await w.persistence.ledgerStore.listEntries(w.businessId, { sourceKind: "purchase_invoice", sourceId: invoice.id })).filter((entry) => entry.reversesEntryId === null);
    expect(live).toHaveLength(2);
    expect((await w.persistence.moneyRepository.listInvoiceMovements(w.businessId, invoice.id)).length).toBe("accountId" in payment() ? 1 : 0);
    expect(await w.domainEventFailures()).toBe(0);
  });

  it("changes nothing the second time, and a late repeat never undoes a second approval", async () => {
    const invoice = await waiting();
    const first = await approve(invoice);
    expect((await undo(invoice.id, first.updatedAt)).status).toBe(200);
    const after = await stored(invoice.id);
    expect((await undo(invoice.id, first.updatedAt)).status).toBe(200);
    expect(await stored(invoice.id)).toEqual(after);

    vi.setSystemTime(Date.now() + 1000);
    const second = await approve(after);
    expect((await undo(invoice.id, first.updatedAt)).body.error?.code).toBe("APPROVAL_UNDO_CHANGED");
    expect((await stored(invoice.id)).updatedAt).toBe(second.updatedAt);
  });

  it("two tabs at once: one approval undone once, and the approval that lost says so", async () => {
    const invoice = await waiting();
    const approved = await approve(invoice);
    const answers = await Promise.all([undo(invoice.id, approved.updatedAt), undo(invoice.id, approved.updatedAt), review(invoice.id, { action: "approve", payment: { status: "unpaid" }, seen: approved.updatedAt })]);
    expect(answers.slice(0, 2).map((answer) => answer.status)).toEqual([200, 200]);
    expect(answers[2].status).toBe(409);
    expect((await stored(invoice.id)).reviewState).not.toBe("approved");
    expect((await w.persistence.tenancyRepository.listAuditEvents(w.businessId)).filter((event) => event.entityId === invoice.id && event.type === "invoice_approval_undone")).toHaveLength(1);
  });

  it("only for a moment, and only while nothing stands on it", async () => {
    const refused = async (invoice: Invoice, approvedAt: string, code: string) => {
      const before = await picture(invoice);
      const answer = await undo(invoice.id, approvedAt);
      expect([answer.status, answer.body.error?.code]).toEqual([409, code]);
      expect(await picture(invoice)).toEqual(before);
    };

    const late = await waiting();
    const lateAt = (await approve(late)).updatedAt;
    vi.setSystemTime(Date.parse(lateAt) + UNDO_APPROVAL_MS + 1000);
    await refused(late, lateAt, "APPROVAL_UNDO_EXPIRED");

    const changed = await waiting();
    const changedAt = (await approve(changed)).updatedAt;
    vi.setSystemTime(Date.now() + 1000);
    const payment = await w.ok<Invoice>("PATCH", `/api/invoices/${changed.id}/payment`, paid());
    await refused(changed, changedAt, "APPROVAL_UNDO_CHANGED");
    await refused(changed, payment.updatedAt, "APPROVAL_UNDO_CHANGED");

    const asset = await waiting();
    await refused(asset, (await approve(asset, { status: "unpaid" }, { isAsset: true })).updatedAt, "APPROVAL_UNDO_ASSET");

    // Part of it matched with a bank line: the invoice itself has not changed.
    const matched = await waiting();
    const matchedAt = (await approve(matched)).updatedAt;
    const line = await w.persistence.moneyRepository.createMovement({
      id: `line-${mode}`, businessId: w.businessId, financialYearId: books.yearId, moneyAccountId: books.bankAccountId, movementDate: "2026-08-04", narrative: "PART PAYMENT", headingId: null, amount: "-50.00",
      origin: "statement", sourceInvoiceId: null, sourceRef: `ref-${mode}`, transferGroupId: null, deletedAt: null, createdBy: w.ownerId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    await w.persistence.allocationWriter.allocate(w.businessId, line.id, [{ source: "purchase_invoice", itemId: matched.id, amountPence: 5000 }], w.ownerId);
    await refused(matched, matchedAt, "APPROVAL_UNDO_BANK");

    // A statement came in and took the recorded payment for the bank's own line.
    const covered = await waiting();
    const coveredAt = (await approve(covered, paid({ paidOn: "2026-08-20" }))).updatedAt;
    vi.setSystemTime(Date.now() + 1000);
    await w.ok("POST", `${w.base}/statement-imports`, { accountId: books.bankAccountId, csv: "Date,Description,Amount\n2026-08-20,SOMEBODY,-120.00\n", mapping: { date: 0, description: 1, amount: 2 } });
    await refused(covered, coveredAt, "APPROVAL_UNDO_BANK");

    // The GST return of its quarter was filed.
    const filed = await waiting();
    const filedAt = (await approve(filed)).updatedAt;
    await w.persistence.profileRepository.syncPeriods(w.businessId, [{ kind: "gst_return", frequency: "quarterly", periodKey: "2026-Q3", periodStart: "2026-07-01", periodEnd: "2026-09-30", dueDate: "2026-10-31" }]);
    const period = (await w.persistence.profileRepository.findPeriod(w.businessId, "gst_return", "2026-Q3"))!;
    await w.persistence.profileRepository.updatePeriod(w.businessId, period.id, { status: "filed" });
    await refused(filed, filedAt, "APPROVAL_UNDO_PERIOD");
    await w.persistence.profileRepository.updatePeriod(w.businessId, period.id, { status: "not_started" });

    // Its period was locked.
    await w.ok("POST", `${w.base}/ledger/locks`, { from: "2026-08-01", to: "2026-08-31", kind: "month", reason: "August is done" });
    await refused(filed, filedAt, "APPROVAL_UNDO_PERIOD");
    await w.ok("POST", `${w.base}/ledger/locks/unlock`, { from: "2026-08-01", to: "2026-08-31", reason: "Not yet" });

    // Voided for good.
    await w.ok("POST", `/api/invoices/${filed.id}/void`, {});
    await refused(filed, filedAt, "INVOICE_VOIDED");
  });

  it("is not for who only looks", async () => {
    const invoice = await waiting();
    const approved = await approve(invoice);
    const viewer = await w.addPerson("viewer");
    expect((await undo(invoice.id, approved.updatedAt, { as: viewer.identity })).status).toBe(403);
    expect((await stored(invoice.id)).reviewState).toBe("approved");
  });

  it("keeps what the owner had just corrected, and what the supplier learned from another invoice", async () => {
    const [first, second] = [await waiting("Two Papers Ltd"), await waiting("Two Papers Ltd")];
    const total = await review(first.id, { approving: true, total: "130.00", coding: [{ headingId: heading(), amount: "130.00", gstTreatment: "exempt" }], supplier: first.supplier, invoiceDate: first.invoiceDate });
    const approvedFirst = await review(first.id, { action: "approve", payment: { status: "unpaid" }, seen: total.body.updatedAt });
    const approvedSecond = await approve(second);
    expect((await undo(first.id, approvedFirst.body.updatedAt)).status).toBe(200);
    expect(await stored(first.id)).toMatchObject({ total: "130.00", confidenceData: { total: 1, supplier: 0.75 } });
    const supplier = async () => (await w.persistence.purchasesRepository.findContactById(w.businessId, first.contactId!))!.defaultHeadingId;
    expect(await supplier()).toBe(heading());
    expect((await undo(second.id, approvedSecond.updatedAt)).status).toBe(200);
  });
});
